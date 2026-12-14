export const MIN_GATE_PASSWORD_LENGTH = 8;
export const MIN_GATE_SECRET_LENGTH = 32;

const PLACEHOLDER_VALUES = new Set([
  "change-me",
  "changeme",
  "change_me",
  "example",
  "password",
  "secret",
  "your-password",
  "your-secret",
  "your_password",
  "your_secret",
]);

function isPlaceholder(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  return (
    normalized.length === 0 ||
    PLACEHOLDER_VALUES.has(normalized) ||
    /^<.*>$/.test(normalized) ||
    /^your[-_ ]/.test(normalized)
  );
}

export type GateConfig = {
  password: string;
  sessionSecret: string;
};

export type GateConfigResult =
  | { ok: true; config: GateConfig }
  | {
      ok: false;
      reason:
        | "password-missing"
        | "password-short"
        | "password-placeholder"
        | "secret-missing"
        | "secret-short"
        | "secret-placeholder";
    };

export function isStrongSessionSecret(secret: string | undefined): secret is string {
  return (
    typeof secret === "string" &&
    secret.length >= MIN_GATE_SECRET_LENGTH &&
    !isPlaceholder(secret)
  );
}

/**
 * Validates demo gate credentials before any password check or cookie is issued.
 * Empty values from `.env.example` and obvious placeholder strings are rejected.
 */
export type GateEnv = {
  DEMO_PASSWORD?: string;
  DEMO_SESSION_SECRET?: string;
  [key: string]: string | undefined;
};

export function getGateConfig(env: GateEnv = process.env): GateConfigResult {
  const password = env.DEMO_PASSWORD;
  const sessionSecret = env.DEMO_SESSION_SECRET;

  if (!password) {
    return { ok: false, reason: "password-missing" };
  }
  if (password.length < MIN_GATE_PASSWORD_LENGTH || password.trim().length === 0) {
    return { ok: false, reason: "password-short" };
  }
  if (isPlaceholder(password)) {
    return { ok: false, reason: "password-placeholder" };
  }

  if (!sessionSecret) {
    return { ok: false, reason: "secret-missing" };
  }
  if (isPlaceholder(sessionSecret)) {
    return { ok: false, reason: "secret-placeholder" };
  }
  if (sessionSecret.length < MIN_GATE_SECRET_LENGTH) {
    return { ok: false, reason: "secret-short" };
  }

  return { ok: true, config: { password, sessionSecret } };
}
