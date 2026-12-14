import type { AdminRole } from "@/lib/admin-types";

/** HttpOnly cookie that stores the FastAPI admin JWT. */
export const ADMIN_COOKIE = "admin_token";

/** Mirrors the API token lifetime: 8 hours. */
export const ADMIN_SESSION_SECONDS = 8 * 60 * 60;

const ROLES: AdminRole[] = ["owner", "admin"];
const MAX_TOKEN_LENGTH = 4096;

export type AdminClaims = {
  sub: number;
  role: AdminRole;
  exp: number;
};

function base64UrlToBytes(value: string): Uint8Array {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padding = normalized.length % 4 === 0 ? "" : "=".repeat(4 - (normalized.length % 4));
  const binary = atob(normalized + padding);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

/**
 * Reads the claims of the admin JWT. This deliberately does not verify the
 * signature: the FastAPI service is the authority and rejects forged tokens.
 * The panel uses the claims only for shell rendering and a cheap expiry check
 * before a request is sent.
 */
export function decodeAdminToken(token: string | undefined | null, now = Date.now()): AdminClaims | null {
  if (!token || token.length > MAX_TOKEN_LENGTH) {
    return null;
  }

  const parts = token.split(".");
  if (parts.length !== 3) {
    return null;
  }

  let payload: unknown;
  try {
    payload = JSON.parse(new TextDecoder().decode(base64UrlToBytes(parts[1])));
  } catch {
    return null;
  }

  if (payload === null || typeof payload !== "object") {
    return null;
  }

  const record = payload as Record<string, unknown>;
  const sub = Number(record.sub);
  const exp = Number(record.exp);
  const role = record.role;

  if (!Number.isSafeInteger(sub) || sub <= 0) {
    return null;
  }
  if (!Number.isFinite(exp) || exp * 1000 <= now) {
    return null;
  }
  if (typeof role !== "string" || !ROLES.includes(role as AdminRole)) {
    return null;
  }

  return { sub, role: role as AdminRole, exp };
}
