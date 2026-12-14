import type { ApiRateLimitResult } from "@/lib/rate-limit";

export const GATE_SERVICE_UNAVAILABLE_MESSAGE = "Сервис временно недоступен";
export const GATE_RATE_LIMITED_MESSAGE = "Слишком много попыток. Попробуйте позже.";
export const GATE_WRONG_PASSWORD_MESSAGE = "Неверный пароль";

export type GateRateLimitMode = "api" | "memory";

export type GateModeResult =
  | { ok: true; mode: GateRateLimitMode }
  | { ok: false; status: 503; code: "RATE_LIMIT_CONFIG"; error: string };

/**
 * Resolves the limiter mode. Memory mode is dev/test only: production must use
 * the API-backed limiter, otherwise the gate fails closed with 503.
 */
export function resolveGateRateLimitMode({
  nodeEnv,
  rateLimitMode,
}: {
  nodeEnv?: string;
  rateLimitMode?: string;
}): GateModeResult {
  const isProduction = nodeEnv === "production";
  const mode = (rateLimitMode ?? (isProduction ? "api" : "memory")).toLowerCase();

  if (isProduction && mode !== "api") {
    return {
      ok: false,
      status: 503,
      code: "RATE_LIMIT_CONFIG",
      error: GATE_SERVICE_UNAVAILABLE_MESSAGE,
    };
  }
  if (mode !== "api" && mode !== "memory") {
    return {
      ok: false,
      status: 503,
      code: "RATE_LIMIT_CONFIG",
      error: GATE_SERVICE_UNAVAILABLE_MESSAGE,
    };
  }

  return { ok: true, mode };
}

export type GateDecision =
  | { status: 200; code: "OK"; issueCookie: true }
  | {
      status: 401 | 429 | 503;
      code: "WRONG_PASSWORD" | "RATE_LIMITED" | "RATE_LIMIT_UNAVAILABLE";
      error: string;
      issueCookie: false;
    };

/**
 * Pure gate outcome after the password check and the rate limiter have run.
 * Only a correct password through an available, non-blocking limiter issues a cookie.
 */
export function decideGateOutcome({
  rateLimit,
  passwordValid,
}: {
  rateLimit: ApiRateLimitResult;
  passwordValid: boolean;
}): GateDecision {
  if (!rateLimit.ok) {
    return {
      status: 503,
      code: "RATE_LIMIT_UNAVAILABLE",
      error: GATE_SERVICE_UNAVAILABLE_MESSAGE,
      issueCookie: false,
    };
  }

  if (!rateLimit.allowed) {
    return {
      status: 429,
      code: "RATE_LIMITED",
      error: GATE_RATE_LIMITED_MESSAGE,
      issueCookie: false,
    };
  }

  if (!passwordValid) {
    return {
      status: 401,
      code: "WRONG_PASSWORD",
      error: GATE_WRONG_PASSWORD_MESSAGE,
      issueCookie: false,
    };
  }

  return { status: 200, code: "OK", issueCookie: true };
}
