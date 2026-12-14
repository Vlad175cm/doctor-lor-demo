import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { getGateConfig } from "@/lib/gate-config";
import {
  decideGateOutcome,
  GATE_SERVICE_UNAVAILABLE_MESSAGE,
  resolveGateRateLimitMode,
} from "@/lib/gate-decision";
import { GATE_COOKIE, signGateToken } from "@/lib/gate";
import {
  checkApiRateLimit,
  checkMemoryRateLimit,
  getTrustedClientIp,
  hashIp,
} from "@/lib/rate-limit";

export const runtime = "nodejs";

function errorResponse(status: number, error: string, code: string) {
  return NextResponse.json(
    { ok: false, error, code },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

function safeEqual(left: string, right: string): boolean {
  // Hashing first keeps the comparison constant-time even when lengths differ.
  const leftHash = createHash("sha256").update(left).digest();
  const rightHash = createHash("sha256").update(right).digest();
  return timingSafeEqual(leftHash, rightHash);
}

export async function POST(request: NextRequest) {
  const configResult = getGateConfig();
  if (!configResult.ok) {
    // Never reveal which env variable failed; the reason is for server logs only.
    console.error(`[gate] invalid configuration: ${configResult.reason}`);
    return errorResponse(503, GATE_SERVICE_UNAVAILABLE_MESSAGE, "GATE_CONFIG_INVALID");
  }

  const { password, sessionSecret } = configResult.config;
  const modeResult = resolveGateRateLimitMode({
    nodeEnv: process.env.NODE_ENV,
    rateLimitMode: process.env.RATE_LIMIT_MODE,
  });
  if (!modeResult.ok) {
    return errorResponse(modeResult.status, modeResult.error, modeResult.code);
  }
  const { mode } = modeResult;

  let submitted: unknown;
  try {
    submitted = await request.json();
  } catch {
    submitted = null;
  }

  const candidate =
    submitted && typeof submitted === "object" && "password" in submitted
      ? (submitted as { password?: unknown }).password
      : undefined;

  const passwordValid = typeof candidate === "string" && safeEqual(candidate, password);
  const ipHash = hashIp(getTrustedClientIp(request.headers), sessionSecret);

  const rateLimit =
    mode === "api"
      ? await checkApiRateLimit({
          baseUrl: process.env.API_BASE_URL ?? "",
          internalToken: process.env.API_INTERNAL_TOKEN ?? "",
          ipHash,
          success: passwordValid,
        })
      : ({ ok: true, allowed: checkMemoryRateLimit(ipHash, passwordValid).allowed } as const);

  if (!rateLimit.ok) {
    // Fail closed: no cookie and no password oracle while the limiter is unavailable.
    console.error(`[gate] rate-limit API unavailable: ${rateLimit.reason}`);
  }

  const decision = decideGateOutcome({ rateLimit, passwordValid });
  if (decision.status !== 200) {
    return errorResponse(decision.status, decision.error, decision.code);
  }

  const token = await signGateToken(sessionSecret);
  const secure =
    request.nextUrl.protocol === "https:" ||
    request.headers.get("x-forwarded-proto") === "https";

  const response = NextResponse.json(
    { ok: true },
    { status: 200, headers: { "Cache-Control": "no-store" } },
  );

  response.cookies.set({
    name: GATE_COOKIE,
    value: token,
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    // No maxAge/expires: the cookie lives until the browser is closed.
  });

  return response;
}
