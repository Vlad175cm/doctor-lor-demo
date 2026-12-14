import { afterEach, describe, expect, it, vi } from "vitest";
import {
  checkApiRateLimit,
  checkMemoryRateLimit,
  getTrustedClientIp,
  getTrustedClientIpOrNull,
  hashIp,
  MEMORY_RATE_LIMIT_MAX_ENTRIES,
  memoryRateLimitFailuresForTests,
  memoryRateLimitSizeForTests,
  resetMemoryRateLimitForTests,
} from "./rate-limit";

const SECRET = "test-secret-0123456789abcdef0123456789abcdef";

afterEach(() => {
  resetMemoryRateLimitForTests();
  vi.restoreAllMocks();
});

describe("getTrustedClientIp", () => {
  const trusted = { trustProxy: true };

  it("prefers x-real-ip over every forwarded header", () => {
    const headers = new Headers({
      "x-real-ip": "203.0.113.10",
      "x-vercel-forwarded-for": "198.51.100.20, 10.0.0.1",
      "x-forwarded-for": "192.0.2.30",
    });

    expect(getTrustedClientIp(headers, trusted)).toBe("203.0.113.10");
  });

  it("uses the first x-vercel-forwarded-for value when x-real-ip is absent", () => {
    const headers = new Headers({
      "x-vercel-forwarded-for": " 198.51.100.20 , 10.0.0.1",
      "x-forwarded-for": "192.0.2.30",
    });

    expect(getTrustedClientIp(headers, trusted)).toBe("198.51.100.20");
  });

  it("trusts the headers on Vercel without extra configuration", () => {
    const headers = new Headers({ "x-real-ip": "203.0.113.10" });

    expect(getTrustedClientIp(headers, { vercel: true, trustProxy: false })).toBe(
      "203.0.113.10",
    );
  });

  it("ignores x-real-ip when no trusted proxy is configured", () => {
    const headers = new Headers({ "x-real-ip": "203.0.113.10" });

    expect(getTrustedClientIp(headers, { vercel: false, trustProxy: false })).toBe(
      "unknown",
    );
  });

  it("ignores spoofable x-forwarded-for", () => {
    const headers = new Headers({ "x-forwarded-for": "192.0.2.30" });

    expect(getTrustedClientIp(headers, trusted)).toBe("unknown");
  });

  it("falls back to x-vercel-forwarded-for when x-real-ip is blank", () => {
    const headers = new Headers({
      "x-real-ip": "  ",
      "x-vercel-forwarded-for": "198.51.100.21",
    });

    expect(getTrustedClientIp(headers, trusted)).toBe("198.51.100.21");
  });

  it("returns unknown when no trusted header is present", () => {
    expect(getTrustedClientIp(new Headers(), trusted)).toBe("unknown");
    expect(getTrustedClientIpOrNull(new Headers(), trusted)).toBeNull();
  });
});

describe("hashIp", () => {
  it("is deterministic, secret-dependent and does not expose the IP", () => {
    const first = hashIp("203.0.113.10", SECRET);
    const second = hashIp("203.0.113.10", SECRET);
    const otherSecret = hashIp("203.0.113.10", "another-secret-0123456789abcdef01234567");

    expect(first).toBe(second);
    expect(first).not.toBe(otherSecret);
    expect(first).toMatch(/^[a-f0-9]{64}$/);
    expect(first).not.toContain("203.0.113.10");
  });
});

describe("checkMemoryRateLimit", () => {
  const now = 1_800_000_000_000;

  it("allows five failures and blocks the sixth", () => {
    const key = "memory-six";
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      expect(checkMemoryRateLimit(key, false, now + attempt).allowed).toBe(true);
    }
    expect(checkMemoryRateLimit(key, false, now + 6).allowed).toBe(false);
  });

  it("clears failures after a successful attempt", () => {
    const key = "memory-success";
    checkMemoryRateLimit(key, false, now);
    checkMemoryRateLimit(key, false, now + 1);
    expect(checkMemoryRateLimit(key, true, now + 2).allowed).toBe(true);
    expect(checkMemoryRateLimit(key, false, now + 3).allowed).toBe(true);
    expect(memoryRateLimitSizeForTests()).toBe(1);
  });

  it("forgets failures outside the 10-minute window", () => {
    const key = "memory-window";
    for (let attempt = 0; attempt < 5; attempt += 1) {
      checkMemoryRateLimit(key, false, now + attempt);
    }
    expect(checkMemoryRateLimit(key, false, now + 10 * 60 * 1000 + 10).allowed).toBe(true);
  });

  it("keeps each IP failures array bounded while staying blocked", () => {
    const key = "memory-bounded-array";

    for (let attempt = 0; attempt < 20; attempt += 1) {
      checkMemoryRateLimit(key, false, now + attempt);
    }

    expect(memoryRateLimitFailuresForTests(key)).toBe(6);
    expect(checkMemoryRateLimit(key, false, now + 21).allowed).toBe(false);
    expect(memoryRateLimitFailuresForTests(key)).toBe(6);
  });

  it("keeps the dev/test map bounded", () => {
    for (let index = 0; index < MEMORY_RATE_LIMIT_MAX_ENTRIES + 10; index += 1) {
      checkMemoryRateLimit(`bounded-${index}`, false, now + index);
    }

    expect(memoryRateLimitSizeForTests()).toBe(MEMORY_RATE_LIMIT_MAX_ENTRIES);
  });
});

describe("checkApiRateLimit", () => {
  const params = {
    baseUrl: "https://api.example.test/",
    internalToken: "internal-token",
    ipHash: "hashed-ip",
    success: false,
  };

  it("posts the exact contract and returns the API decision", async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify({ allowed: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const result = await checkApiRateLimit({
      ...params,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(result).toEqual({ ok: true, allowed: true });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.example.test/internal/attempts");
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({
      "Content-Type": "application/json",
      "X-Internal-Token": "internal-token",
    });
    expect(JSON.parse(String(init.body))).toEqual({
      ip_hash: "hashed-ip",
      kind: "gate",
      success: false,
    });
  });

  it("pins the blocked contract: 200 {allowed:false} is not an outage", async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify({ allowed: false }), { status: 200 }),
    );

    const result = await checkApiRateLimit({
      ...params,
      success: true,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(result).toEqual({ ok: true, allowed: false });
  });

  it("treats a 429 from the limiter as blocked, not as an outage", async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify({ detail: "Too Many Requests" }), { status: 429 }),
    );

    const result = await checkApiRateLimit({
      ...params,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(result).toEqual({ ok: true, allowed: false });
  });

  it("fails closed when fetch rejects", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("ECONNREFUSED");
    });

    const result = await checkApiRateLimit({
      ...params,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(result).toEqual({ ok: false, reason: "unavailable" });
  });

  it("fails closed on a non-2xx response", async () => {
    const fetchImpl = vi.fn(async () => new Response("upstream failed", { status: 502 }));

    const result = await checkApiRateLimit({
      ...params,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(result).toEqual({ ok: false, reason: "unavailable" });
  });

  it("rejects malformed JSON and missing allowed flags", async () => {
    const invalidJson = vi.fn(async () => new Response("not-json", { status: 200 }));
    expect(
      await checkApiRateLimit({
        ...params,
        fetchImpl: invalidJson as unknown as typeof fetch,
      }),
    ).toEqual({ ok: false, reason: "invalid-response" });

    const missingFlag = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    expect(
      await checkApiRateLimit({
        ...params,
        fetchImpl: missingFlag as unknown as typeof fetch,
      }),
    ).toEqual({ ok: false, reason: "invalid-response" });
  });

  it("does not call the API when URL or token is missing", async () => {
    const fetchImpl = vi.fn();

    expect(
      await checkApiRateLimit({
        ...params,
        baseUrl: "",
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).toEqual({ ok: false, reason: "not-configured" });
    expect(
      await checkApiRateLimit({
        ...params,
        internalToken: "",
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).toEqual({ ok: false, reason: "not-configured" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
