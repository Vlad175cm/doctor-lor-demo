import { describe, expect, it } from "vitest";
import {
  decideGateOutcome,
  GATE_RATE_LIMITED_MESSAGE,
  GATE_SERVICE_UNAVAILABLE_MESSAGE,
  GATE_WRONG_PASSWORD_MESSAGE,
  resolveGateRateLimitMode,
} from "./gate-decision";

describe("resolveGateRateLimitMode", () => {
  it("fails closed with 503 when production uses memory mode", () => {
    expect(
      resolveGateRateLimitMode({ nodeEnv: "production", rateLimitMode: "memory" }),
    ).toEqual({
      ok: false,
      status: 503,
      code: "RATE_LIMIT_CONFIG",
      error: GATE_SERVICE_UNAVAILABLE_MESSAGE,
    });
  });

  it("defaults production to the API limiter and dev/test to memory", () => {
    expect(resolveGateRateLimitMode({ nodeEnv: "production" })).toEqual({
      ok: true,
      mode: "api",
    });
    expect(resolveGateRateLimitMode({ nodeEnv: "development" })).toEqual({
      ok: true,
      mode: "memory",
    });
    expect(resolveGateRateLimitMode({ nodeEnv: "test" })).toEqual({
      ok: true,
      mode: "memory",
    });
  });

  it("normalizes the mode and rejects unknown values", () => {
    expect(
      resolveGateRateLimitMode({ nodeEnv: "production", rateLimitMode: "API" }),
    ).toEqual({ ok: true, mode: "api" });
    expect(resolveGateRateLimitMode({ rateLimitMode: "redis" })).toEqual({
      ok: false,
      status: 503,
      code: "RATE_LIMIT_CONFIG",
      error: GATE_SERVICE_UNAVAILABLE_MESSAGE,
    });
  });
});

describe("decideGateOutcome", () => {
  it("fails closed with 503 and no cookie when the API limiter is unavailable", () => {
    const decision = decideGateOutcome({
      rateLimit: { ok: false, reason: "unavailable" },
      passwordValid: true,
    });

    expect(decision).toEqual({
      status: 503,
      code: "RATE_LIMIT_UNAVAILABLE",
      error: GATE_SERVICE_UNAVAILABLE_MESSAGE,
      issueCookie: false,
    });
  });

  it("issues a cookie only when the limiter allows and the password is valid", () => {
    expect(
      decideGateOutcome({
        rateLimit: { ok: true, allowed: true },
        passwordValid: true,
      }),
    ).toEqual({ status: 200, code: "OK", issueCookie: true });
  });

  it("returns 401 without a cookie for a wrong password", () => {
    expect(
      decideGateOutcome({
        rateLimit: { ok: true, allowed: true },
        passwordValid: false,
      }),
    ).toEqual({
      status: 401,
      code: "WRONG_PASSWORD",
      error: GATE_WRONG_PASSWORD_MESSAGE,
      issueCookie: false,
    });
  });

  it("returns the 429 contract without a cookie when blocked", () => {
    expect(
      decideGateOutcome({
        rateLimit: { ok: true, allowed: false },
        passwordValid: true,
      }),
    ).toEqual({
      status: 429,
      code: "RATE_LIMITED",
      error: GATE_RATE_LIMITED_MESSAGE,
      issueCookie: false,
    });
  });
});
