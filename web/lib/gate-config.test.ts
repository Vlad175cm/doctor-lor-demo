import { describe, expect, it } from "vitest";
import {
  getGateConfig,
  isStrongSessionSecret,
  MIN_GATE_PASSWORD_LENGTH,
  MIN_GATE_SECRET_LENGTH,
} from "./gate-config";

const validEnv = {
  DEMO_PASSWORD: "testpass",
  DEMO_SESSION_SECRET: "test-secret-0123456789abcdef0123456789abcdef",
};

describe("getGateConfig", () => {
  it("accepts a password and secret at the minimum lengths", () => {
    const env = {
      DEMO_PASSWORD: "12345678",
      DEMO_SESSION_SECRET: "a".repeat(MIN_GATE_SECRET_LENGTH),
    };

    expect(getGateConfig(env)).toEqual({
      ok: true,
      config: {
        password: env.DEMO_PASSWORD,
        sessionSecret: env.DEMO_SESSION_SECRET,
      },
    });
    expect(MIN_GATE_PASSWORD_LENGTH).toBe(8);
    expect(MIN_GATE_SECRET_LENGTH).toBe(32);
  });

  it("rejects missing and empty values from .env.example", () => {
    expect(getGateConfig({})).toEqual({ ok: false, reason: "password-missing" });
    expect(getGateConfig({ DEMO_PASSWORD: "" })).toEqual({
      ok: false,
      reason: "password-missing",
    });
    expect(
      getGateConfig({ DEMO_PASSWORD: "testpass", DEMO_SESSION_SECRET: "" }),
    ).toEqual({ ok: false, reason: "secret-missing" });
  });

  it("rejects short credentials", () => {
    expect(getGateConfig({ DEMO_PASSWORD: "short" })).toEqual({
      ok: false,
      reason: "password-short",
    });
    expect(
      getGateConfig({
        DEMO_PASSWORD: "testpass",
        DEMO_SESSION_SECRET: "too-short",
      }),
    ).toEqual({ ok: false, reason: "secret-short" });
  });

  it("rejects obvious placeholders", () => {
    expect(
      getGateConfig({ DEMO_PASSWORD: "change-me", DEMO_SESSION_SECRET: validEnv.DEMO_SESSION_SECRET }),
    ).toEqual({ ok: false, reason: "password-placeholder" });
    expect(
      getGateConfig({
        DEMO_PASSWORD: "testpass",
        DEMO_SESSION_SECRET: "your-secret",
      }),
    ).toEqual({ ok: false, reason: "secret-placeholder" });
    expect(
      getGateConfig({
        DEMO_PASSWORD: "testpass",
        DEMO_SESSION_SECRET: "your-secret-0123456789abcdef0123456789abcdef",
      }),
    ).toEqual({ ok: false, reason: "secret-placeholder" });
  });

  it("validates a strong session secret independently", () => {
    expect(isStrongSessionSecret(validEnv.DEMO_SESSION_SECRET)).toBe(true);
    expect(isStrongSessionSecret("short")).toBe(false);
    expect(isStrongSessionSecret(undefined)).toBe(false);
    expect(isStrongSessionSecret("a".repeat(MIN_GATE_SECRET_LENGTH))).toBe(true);
  });
});
