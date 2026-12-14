import { NextResponse, type NextRequest } from "next/server";
import {
  clearAdminCookie,
  isSecureRequest,
  setAdminCookie,
} from "@/lib/admin-cookie";
import { getTrustedClientIp } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_USER_AGENT_LENGTH = 512;
const UPSTREAM_TIMEOUT_MS = 10_000;
const NO_STORE = { "Cache-Control": "no-store" };

type LoginPayload = {
  access_token?: unknown;
  token_type?: unknown;
  user?: unknown;
};

function json(status: number, body: unknown, extraHeaders?: HeadersInit) {
  return NextResponse.json(body, {
    status,
    headers: { ...NO_STORE, ...(extraHeaders ? Object.fromEntries(new Headers(extraHeaders)) : {}) },
  });
}

function isLoginUser(value: unknown): value is { id: number; username: string; role: string } {
  if (value === null || typeof value !== "object") {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.id === "number" &&
    typeof record.username === "string" &&
    (record.role === "owner" || record.role === "admin")
  );
}

export async function POST(request: NextRequest) {
  const baseUrl = process.env.API_BASE_URL;
  const internalToken = process.env.API_INTERNAL_TOKEN;

  if (!baseUrl || !internalToken) {
    console.error("[admin-login] API_BASE_URL or API_INTERNAL_TOKEN is not configured");
    return json(503, { error: "Вход временно недоступен. Попробуйте позже." });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json(400, { error: "Некорректный запрос" });
  }

  if (body === null || typeof body !== "object") {
    return json(401, { error: "Неверный логин или пароль" });
  }

  const record = body as Record<string, unknown>;
  const username = typeof record.username === "string" ? record.username.trim() : "";
  const password = typeof record.password === "string" ? record.password : "";
  if (!username || !password) {
    return json(401, { error: "Неверный логин или пароль" });
  }

  const headers = new Headers({
    Accept: "application/json",
    "Content-Type": "application/json",
    "X-Internal-Token": internalToken,
    "X-Client-IP": getTrustedClientIp(request.headers),
  });
  const userAgent = request.headers.get("user-agent");
  if (userAgent) {
    headers.set("X-Client-User-Agent", userAgent.slice(0, MAX_USER_AGENT_LENGTH));
  }

  let upstream: Response;
  try {
    upstream = await fetch(`${baseUrl.replace(/\/+$/, "")}/admin/login`, {
      method: "POST",
      headers,
      body: JSON.stringify({ username, password }),
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch (error) {
    console.error("[admin-login] upstream request failed", error);
    return json(503, { error: "Вход временно недоступен. Попробуйте позже." });
  }

  if (upstream.status === 429) {
    const response = json(429, { error: "Слишком много попыток. Попробуйте позже." });
    const retryAfter = upstream.headers.get("retry-after");
    if (retryAfter) {
      response.headers.set("Retry-After", retryAfter);
    }
    return response;
  }

  if (upstream.status === 401) {
    const response = json(401, { error: "Неверный логин или пароль" });
    // A stale/revoked cookie from an earlier session must not survive a
    // failed login, otherwise the login page could bounce back to the panel.
    clearAdminCookie(response, isSecureRequest(request));
    return response;
  }

  if (!upstream.ok) {
    console.error(`[admin-login] upstream returned ${upstream.status}`);
    return json(503, { error: "Вход временно недоступен. Попробуйте позже." });
  }

  let payload: LoginPayload;
  try {
    payload = (await upstream.json()) as LoginPayload;
  } catch {
    return json(503, { error: "Вход временно недоступен. Попробуйте позже." });
  }

  if (
    typeof payload.access_token !== "string" ||
    payload.access_token.length < 20 ||
    !isLoginUser(payload.user)
  ) {
    console.error("[admin-login] upstream returned an unexpected payload");
    return json(503, { error: "Вход временно недоступен. Попробуйте позже." });
  }

  const response = json(200, { user: payload.user });
  setAdminCookie(response, payload.access_token, isSecureRequest(request));
  return response;
}
