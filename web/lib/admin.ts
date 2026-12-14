import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { adminHomePath, adminLoginPath, getAdminEntryPath } from "@/lib/admin-path";
import { decodeAdminToken, type AdminClaims } from "@/lib/admin-token";
import type { AdminUser } from "@/lib/admin-types";
import { getTrustedClientIp } from "@/lib/rate-limit";

const MAX_USER_AGENT_LENGTH = 512;
const UPSTREAM_TIMEOUT_MS = 10_000;

export { ADMIN_COOKIE, ADMIN_SESSION_SECONDS, decodeAdminToken } from "@/lib/admin-token";
export type { AdminClaims } from "@/lib/admin-token";

export type AdminSession = {
  token: string;
  claims: AdminClaims;
  user: AdminUser;
};

export type AdminFetchResult<T> =
  | { ok: true; status: number; data: T }
  | { ok: false; status: number; error: string };

export async function getAdminToken(): Promise<string | undefined> {
  const store = await cookies();
  return store.get("admin_token")?.value;
}

export function isAdminApiConfigured(): boolean {
  return Boolean(process.env.API_BASE_URL && process.env.API_INTERNAL_TOKEN);
}

function errorFromPayload(payload: unknown): string {
  if (payload !== null && typeof payload === "object") {
    const record = payload as Record<string, unknown>;
    if (typeof record.error === "string" && record.error.trim()) {
      return record.error;
    }
    if (typeof record.detail === "string" && record.detail.trim()) {
      return record.detail;
    }
  }
  return "Ошибка API";
}

/**
 * Server-side call to FastAPI `/admin/*`. Adds the internal token, the JWT
 * from the HttpOnly cookie, the trusted client IP and the user agent. The
 * browser never learns the API origin or the internal token.
 */
export async function adminFetch<T>(
  path: string,
  init: RequestInit = {},
  tokenOverride?: string,
): Promise<AdminFetchResult<T>> {
  const baseUrl = process.env.API_BASE_URL;
  const internalToken = process.env.API_INTERNAL_TOKEN;
  const token = tokenOverride ?? (await getAdminToken());

  if (!baseUrl || !internalToken) {
    return { ok: false, status: 503, error: "API не настроен" };
  }
  if (!token) {
    return { ok: false, status: 401, error: "Требуется вход в админ-панель" };
  }
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("..")) {
    return { ok: false, status: 400, error: "Некорректный путь" };
  }

  const requestHeaders = new Headers({
    Accept: "application/json",
    "X-Internal-Token": internalToken,
    Authorization: `Bearer ${token}`,
  });

  const incomingHeaders = await headers();
  requestHeaders.set("X-Client-IP", getTrustedClientIp(incomingHeaders));
  const userAgent = incomingHeaders.get("user-agent");
  if (userAgent) {
    requestHeaders.set("X-Client-User-Agent", userAgent.slice(0, MAX_USER_AGENT_LENGTH));
  }
  if (init.body !== undefined && !requestHeaders.has("Content-Type")) {
    requestHeaders.set("Content-Type", "application/json");
  }

  let upstream: Response;
  try {
    upstream = await fetch(`${baseUrl.replace(/\/+$/, "")}${path}`, {
      ...init,
      headers: requestHeaders,
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch {
    return { ok: false, status: 503, error: "API недоступен" };
  }

  if (upstream.status === 204) {
    return { ok: true, status: 204, data: null as T };
  }

  const text = await upstream.text();
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }

  if (!upstream.ok) {
    return {
      ok: false,
      status: upstream.status,
      error: errorFromPayload(payload),
    };
  }

  if (payload === null) {
    return { ok: false, status: 502, error: "Некорректный ответ API" };
  }

  return { ok: true, status: upstream.status, data: payload as T };
}

export async function getMe(tokenOverride?: string): Promise<AdminUser | null> {
  const result = await adminFetch<AdminUser>("/admin/me", {}, tokenOverride);
  return result.ok ? result.data : null;
}

/**
 * Server-side session check for the login screen. Unsigned JWT claims are
 * never enough: the FastAPI `/admin/me` must accept the token. A missing API,
 * a network error or a 401 all mean "not logged in" so the form is shown
 * instead of redirecting into a redirect loop.
 */
export async function isAdminLoggedIn(): Promise<boolean> {
  const token = await getAdminToken();
  if (!token || !isAdminApiConfigured()) {
    return false;
  }
  const result = await adminFetch<AdminUser>("/admin/me", {}, token);
  return result.ok;
}

/**
 * Panel guard. Missing, malformed or expired claims send the browser to the
 * login screen. The API is authoritative: `/admin/me` must confirm the user
 * and role. Any outage or rejection fails closed (login), so owner-only UI is
 * never built from unsigned token claims.
 */
export async function requireAdmin(): Promise<AdminSession> {
  const basePath = getAdminEntryPath();
  const token = await getAdminToken();
  const claims = decodeAdminToken(token);
  if (!token || !claims || !isAdminApiConfigured()) {
    redirect(adminLoginPath(basePath));
  }

  const result = await adminFetch<AdminUser>("/admin/me", {}, token);
  if (!result.ok) {
    redirect(adminLoginPath(basePath));
  }

  return { token, claims, user: result.data };
}

export async function requireOwner(): Promise<AdminSession> {
  const session = await requireAdmin();
  if (session.user.role !== "owner") {
    redirect(adminHomePath(getAdminEntryPath()));
  }
  return session;
}
