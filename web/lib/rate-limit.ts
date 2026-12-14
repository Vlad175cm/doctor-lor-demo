import { createHmac } from "node:crypto";

export const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
export const MAX_FAILED_ATTEMPTS = 5;
export const MEMORY_RATE_LIMIT_MAX_ENTRIES = 5_000;

/**
 * Trusted IP sources only. `x-forwarded-for` is intentionally ignored because
 * clients can spoof it. On Vercel the platform sets `x-real-ip`; on a
 * self-hosted setup the same header is trusted only when the deployment
 * explicitly runs behind a reverse proxy that overwrites it
 * (`TRUSTED_PROXY_IP=1`). Otherwise the header is ignored.
 */
export type TrustedIpOptions = {
  vercel?: boolean;
  trustProxy?: boolean;
};

export function getTrustedClientIpOrNull(
  headers: Headers,
  options: TrustedIpOptions = {},
): string | null {
  const {
    vercel = process.env.VERCEL === "1",
    trustProxy = process.env.TRUSTED_PROXY_IP === "1",
  } = options;

  if (!vercel && !trustProxy) {
    return null;
  }

  const realIp = headers.get("x-real-ip")?.trim();
  if (realIp) {
    return realIp;
  }

  const vercelForwarded = headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim();
  if (vercelForwarded) {
    return vercelForwarded;
  }

  return null;
}

/** Rate-limit key fallback; never forwarded as a client IP to upstream APIs. */
export function getTrustedClientIp(
  headers: Headers,
  options: TrustedIpOptions = {},
): string {
  return getTrustedClientIpOrNull(headers, options) ?? "unknown";
}

/** Keyed hash so the API limiter never receives a raw client IP. */
export function hashIp(ip: string, secret: string): string {
  return createHmac("sha256", secret).update(ip).digest("hex");
}

type MemoryAttempt = number[];

/**
 * Dev/test-only fallback. The map is bounded so a burst of unique IPs cannot
 * grow memory without limit; it is not shared between serverless instances.
 */
const memoryAttempts = new Map<string, MemoryAttempt>();

export function resetMemoryRateLimitForTests() {
  memoryAttempts.clear();
}

export function memoryRateLimitSizeForTests() {
  return memoryAttempts.size;
}

export function memoryRateLimitFailuresForTests(ipHash: string) {
  return memoryAttempts.get(ipHash)?.length ?? 0;
}

export function checkMemoryRateLimit(
  ipHash: string,
  success: boolean,
  now = Date.now(),
): { allowed: boolean } {
  if (success) {
    memoryAttempts.delete(ipHash);
    return { allowed: true };
  }

  let failures = (memoryAttempts.get(ipHash) ?? []).filter(
    (time) => now - time < RATE_LIMIT_WINDOW_MS,
  );
  failures.push(now);
  if (failures.length > MAX_FAILED_ATTEMPTS + 1) {
    // Keep the array bounded while preserving enough attempts to stay blocked.
    failures = failures.slice(-(MAX_FAILED_ATTEMPTS + 1));
  }

  // Refresh insertion order, then evict the oldest entry if the map is full.
  memoryAttempts.delete(ipHash);
  memoryAttempts.set(ipHash, failures);
  while (memoryAttempts.size > MEMORY_RATE_LIMIT_MAX_ENTRIES) {
    const oldest = memoryAttempts.keys().next().value;
    if (oldest === undefined) {
      break;
    }
    memoryAttempts.delete(oldest);
  }

  return { allowed: failures.length <= MAX_FAILED_ATTEMPTS };
}

export type ApiRateLimitResult =
  | { ok: true; allowed: boolean }
  | { ok: false; reason: "not-configured" | "unavailable" | "invalid-response" };

export type ApiRateLimitParams = {
  baseUrl: string;
  internalToken: string;
  ipHash: string;
  success: boolean;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

/**
 * Calls the Task 5 internal limiter. The response contract is `{allowed:boolean}`.
 * Any network/response failure is returned as `ok:false`; production fails closed.
 */
export async function checkApiRateLimit({
  baseUrl,
  internalToken,
  ipHash,
  success,
  fetchImpl,
  timeoutMs = 3_000,
}: ApiRateLimitParams): Promise<ApiRateLimitResult> {
  if (!baseUrl || !internalToken) {
    return { ok: false, reason: "not-configured" };
  }

  const fetchFn = fetchImpl ?? fetch;
  let response: Response;

  try {
    response = await fetchFn(`${baseUrl.replace(/\/+$/, "")}/internal/attempts`, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "X-Internal-Token": internalToken,
      },
      body: JSON.stringify({ ip_hash: ipHash, kind: "gate", success }),
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    return { ok: false, reason: "unavailable" };
  }

  // The limiter may signal a block with 429. That is a policy decision, not an outage.
  if (response.status === 429) {
    return { ok: true, allowed: false };
  }

  if (!response.ok) {
    return { ok: false, reason: "unavailable" };
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    return { ok: false, reason: "invalid-response" };
  }

  if (
    typeof data !== "object" ||
    data === null ||
    !("allowed" in data) ||
    typeof (data as { allowed?: unknown }).allowed !== "boolean"
  ) {
    return { ok: false, reason: "invalid-response" };
  }

  return { ok: true, allowed: (data as { allowed: boolean }).allowed };
}
