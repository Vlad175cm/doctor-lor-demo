import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST as loginPOST } from "../../app/api/admin/login/route";
import { POST as logoutPOST } from "../../app/api/admin/logout/route";
import {
  GET as adminProxyGET,
  POST as adminProxyPOST,
} from "../../app/api/admin/[...path]/route";

const API_BASE_URL = "https://api.example.test/";
const API_INTERNAL_TOKEN = "internal-token";

function b64url(value: string): string {
  return Buffer.from(value).toString("base64url");
}

function adminToken(role = "owner", signature = "test-signature"): string {
  const now = Math.floor(Date.now() / 1000);
  return `${b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }))}.${b64url(
    JSON.stringify({ sub: 1, role, exp: now + 3600 }),
  )}.${signature}`;
}

function loginRequest(
  body: Record<string, unknown>,
  url = "http://localhost/api/admin/login",
  headers: Record<string, string> = {},
): NextRequest {
  return new NextRequest(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

function proxyRequest({
  url = "http://localhost/api/admin/services",
  method = "GET",
  token,
  body,
  headers = {},
}: {
  url?: string;
  method?: string;
  token?: string;
  body?: string;
  headers?: Record<string, string>;
} = {}): NextRequest {
  const requestHeaders = new Headers(headers);
  if (token) {
    requestHeaders.set("cookie", `admin_token=${token}`);
  }
  return new NextRequest(url, {
    method,
    headers: requestHeaders,
    body: method === "GET" || method === "HEAD" ? undefined : body,
  });
}

function params(path: string[]): { params: Promise<{ path: string[] }> } {
  return { params: Promise.resolve({ path }) };
}

function mockUpstream(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
) {
  const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => {
    void _input;
    void _init;
    return new Response(status === 204 ? null : JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json", ...headers },
    });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function setCookieHeader(response: Response): string {
  return response.headers.get("set-cookie") ?? "";
}

async function json(response: Response): Promise<unknown> {
  return response.json();
}

beforeEach(() => {
  process.env.API_BASE_URL = API_BASE_URL;
  process.env.API_INTERNAL_TOKEN = API_INTERNAL_TOKEN;
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete process.env.API_BASE_URL;
  delete process.env.API_INTERNAL_TOKEN;
});

describe("POST /api/admin/login", () => {
  it("sets an HttpOnly, SameSite=Lax, session-long cookie on success", async () => {
    const token = adminToken();
    const fetchMock = mockUpstream(200, {
      access_token: token,
      token_type: "bearer",
      user: { id: 1, username: "lyzlov", role: "owner" },
    });

    const response = await loginPOST(loginRequest({ username: "lyzlov", password: "secret" }));
    const cookie = setCookieHeader(response);

    expect(response.status).toBe(200);
    expect(await json(response)).toEqual({
      user: { id: 1, username: "lyzlov", role: "owner" },
    });
    expect(cookie).toContain(`admin_token=${token}`);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=lax/i);
    expect(cookie).toMatch(/Path=\//);
    expect(cookie).toMatch(/Max-Age=28800/);
    expect(cookie).not.toMatch(/Secure/i);

    const init = fetchMock.mock.calls[0][1] as RequestInit;
    const headers = new Headers(init.headers);
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.test/admin/login");
    expect(headers.get("X-Internal-Token")).toBe(API_INTERNAL_TOKEN);
    expect(init.method).toBe("POST");
  });

  it("adds Secure when the request is HTTPS", async () => {
    mockUpstream(200, {
      access_token: adminToken(),
      user: { id: 1, username: "lyzlov", role: "owner" },
    });

    const response = await loginPOST(
      loginRequest(
        { username: "lyzlov", password: "secret" },
        "https://localhost/api/admin/login",
      ),
    );

    expect(setCookieHeader(response)).toMatch(/Secure/i);
  });

  it("clears the stale admin cookie when upstream returns 401", async () => {
    mockUpstream(401, { detail: "Invalid username or password" });

    const response = await loginPOST(loginRequest({ username: "lyzlov", password: "wrong" }));
    const cookie = setCookieHeader(response);

    expect(response.status).toBe(401);
    expect(await json(response)).toEqual({ error: "Неверный логин или пароль" });
    expect(cookie).toContain("admin_token=");
    expect(cookie).toMatch(/Max-Age=0/i);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=lax/i);
  });

  it("forwards 429 and Retry-After without issuing a cookie", async () => {
    mockUpstream(
      429,
      { detail: "Too many login attempts, try again later" },
      { "retry-after": "600" },
    );

    const response = await loginPOST(loginRequest({ username: "lyzlov", password: "wrong" }));

    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("600");
    expect(setCookieHeader(response)).toBe("");
  });
});

describe("POST /api/admin/logout", () => {
  it("always clears the admin cookie, including HttpOnly/SameSite flags", async () => {
    const response = await logoutPOST(
      new NextRequest("http://localhost/api/admin/logout", { method: "POST" }),
    );
    const cookie = setCookieHeader(response);

    expect(response.status).toBe(200);
    expect(cookie).toContain("admin_token=");
    expect(cookie).toMatch(/Max-Age=0/i);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=lax/i);
    expect(cookie).not.toMatch(/Secure/i);
  });

  it("uses Secure on HTTPS", async () => {
    const response = await logoutPOST(
      new NextRequest("https://localhost/api/admin/logout", { method: "POST" }),
    );

    expect(setCookieHeader(response)).toMatch(/Secure/i);
  });
});

describe("/api/admin/[...path] proxy", () => {
  it("rejects a missing token locally and clears the cookie", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const response = await adminProxyGET(proxyRequest(), params(["services"]));

    expect(response.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(setCookieHeader(response)).toContain("admin_token=");
    expect(setCookieHeader(response)).toMatch(/Max-Age=0/i);
  });

  it("rejects an expired/unsigned-claims token locally", async () => {
    const expired = `${b64url(JSON.stringify({ alg: "HS256" }))}.${b64url(
      JSON.stringify({ sub: 1, role: "owner", exp: Math.floor(Date.now() / 1000) - 1 }),
    )}.signature`;
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const response = await adminProxyGET(
      proxyRequest({ token: expired }),
      params(["services"]),
    );

    expect(response.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("forwards method, body, query and auth headers upstream", async () => {
    const token = adminToken();
    const fetchMock = mockUpstream(201, { id: 7 });

    const response = await adminProxyPOST(
      proxyRequest({
        url: "http://localhost/api/admin/appointments?date_from=2026-12-20",
        method: "POST",
        token,
        body: JSON.stringify({ service_id: 7 }),
        headers: { "content-type": "application/json" },
      }),
      params(["appointments"]),
    );

    expect(response.status).toBe(201);
    expect(await json(response)).toEqual({ id: 7 });

    const [url, init] = fetchMock.mock.calls[0];
    const headers = new Headers(init?.headers);
    expect(url).toBe(
      "https://api.example.test/admin/appointments?date_from=2026-12-20",
    );
    expect(init?.method).toBe("POST");
    expect(init?.body).toBe(JSON.stringify({ service_id: 7 }));
    expect(headers.get("Authorization")).toBe(`Bearer ${token}`);
    expect(headers.get("X-Internal-Token")).toBe(API_INTERNAL_TOKEN);
  });

  it("clears the cookie when FastAPI rejects a forged signed JWT", async () => {
    const forged = adminToken("owner", "forged-signature");
    const fetchMock = mockUpstream(401, { detail: "Invalid or revoked token" });

    const response = await adminProxyGET(
      proxyRequest({ token: forged }),
      params(["appointments"]),
    );

    expect(response.status).toBe(401);
    expect(await json(response)).toEqual({ detail: "Invalid or revoked token" });
    expect(new Headers(fetchMock.mock.calls[0][1]?.headers).get("Authorization")).toBe(
      `Bearer ${forged}`,
    );
    expect(setCookieHeader(response)).toContain("admin_token=");
    expect(setCookieHeader(response)).toMatch(/Max-Age=0/i);
    expect(setCookieHeader(response)).toMatch(/HttpOnly/i);
  });

  it("clears the cookie on a 401 even when the upstream body is not JSON", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("Unauthorized", { status: 401 })),
    );

    const response = await adminProxyGET(
      proxyRequest({ token: adminToken() }),
      params(["appointments"]),
    );

    expect(response.status).toBe(401);
    expect(setCookieHeader(response)).toContain("admin_token=");
    expect(setCookieHeader(response)).toMatch(/Max-Age=0/i);
  });

  it("forwards 429 and Retry-After from the upstream limiter", async () => {
    mockUpstream(
      429,
      { detail: "Too many requests" },
      { "retry-after": "42" },
    );

    const response = await adminProxyGET(
      proxyRequest({ token: adminToken() }),
      params(["appointments"]),
    );

    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("42");
    expect(await json(response)).toEqual({ detail: "Too many requests" });
  });
});
