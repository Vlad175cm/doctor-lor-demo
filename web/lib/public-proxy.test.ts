import { describe, expect, it, vi } from "vitest";
import {
  buildUpstreamUrl,
  MAX_REQUEST_BODY_BYTES,
  proxyPublicRequest,
  type ProxyRequestLike,
} from "./public-proxy";

const ENV = {
  API_BASE_URL: "https://api.example.test/",
  API_INTERNAL_TOKEN: "internal-token",
};

type Captured = { url: string; init: RequestInit };

function fakeRequest({
  method = "GET",
  url = "http://localhost:3000/api/public/slots?date=2026-12-15&service_id=101",
  headers = {},
  body = "",
}: {
  method?: string;
  url?: string;
  headers?: Record<string, string>;
  body?: string;
} = {}): ProxyRequestLike & { text: ReturnType<typeof vi.fn> } {
  const text = vi.fn(async () => body);
  return { method, url, headers: new Headers(headers), text };
}

function upstream(
  status: number,
  body: unknown,
  headers: Record<string, string> = { "content-type": "application/json" },
): { fetchImpl: typeof fetch; captured: Captured[] } {
  const captured: Captured[] = [];
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    captured.push({ url: String(input), init: init ?? {} });
    return new Response(body === null ? null : JSON.stringify(body), { status, headers });
  });
  return { fetchImpl: fetchImpl as unknown as typeof fetch, captured };
}

async function json(response: Response): Promise<unknown> {
  return response.json();
}

describe("buildUpstreamUrl", () => {
  it("preserves path segments and the query string", () => {
    expect(
      buildUpstreamUrl(
        "https://api.example.test/",
        ["slots"],
        "?date=2026-12-15&service_id=101",
      ),
    ).toBe("https://api.example.test/public/slots?date=2026-12-15&service_id=101");
  });

  it("encodes segments and strips trailing slashes from the base", () => {
    expect(
      buildUpstreamUrl("https://api.example.test///", ["appointments", "a b"], "?x=1"),
    ).toBe("https://api.example.test/public/appointments/a%20b?x=1");
  });

  it.each([
    [[]],
    [["."]],
    [[".."]],
    [[""]],
    [["slots", ".."]],
    [["a/b"]],
    [["a\\b"]],
  ])("rejects unsafe path %j", (path) => {
    expect(buildUpstreamUrl("https://api.example.test", path, "")).toBeNull();
  });
});

describe("proxyPublicRequest", () => {
  it("returns 503 without calling upstream when the API env is missing", async () => {
    const fetchImpl = vi.fn();
    const response = await proxyPublicRequest(fakeRequest(), ["slots"], {
      env: {},
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(response.status).toBe(503);
    expect(await json(response)).toEqual({ error: "Онлайн-запись временно недоступна" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("returns 404 for an empty or traversing path without calling upstream", async () => {
    const fetchImpl = vi.fn();

    for (const path of [[], [".."], ["slots", ""], ["a/b"]]) {
      const response = await proxyPublicRequest(fakeRequest(), path, {
        env: ENV,
        fetchImpl: fetchImpl as unknown as typeof fetch,
      });
      expect(response.status).toBe(404);
      expect(await json(response)).toEqual({ error: "Not found" });
    }

    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("forwards the upstream URL, query, method, internal token and no-store", async () => {
    const { fetchImpl, captured } = upstream(201, { public_id: "abc" });
    const request = fakeRequest({ method: "POST", body: '{"service_id":1}' });

    const response = await proxyPublicRequest(request, ["appointments"], {
      env: ENV,
      fetchImpl,
    });

    expect(response.status).toBe(201);
    expect(await json(response)).toEqual({ public_id: "abc" });
    expect(captured).toHaveLength(1);
    expect(captured[0].url).toBe(
      "https://api.example.test/public/appointments?date=2026-12-15&service_id=101",
    );
    expect(captured[0].init.method).toBe("POST");
    expect(captured[0].init.body).toBe('{"service_id":1}');
    expect(captured[0].init.redirect).toBe("manual");
    expect(captured[0].init.cache).toBe("no-store");
    const headers = new Headers(captured[0].init.headers);
    expect(headers.get("X-Internal-Token")).toBe("internal-token");
    expect(headers.get("Accept")).toBe("application/json");
  });

  it.each([201, 409, 503])("forwards upstream status %i and its body", async (status) => {
    const body = status === 409 ? { detail: "Slot is already booked" } : { ok: true };
    const { fetchImpl } = upstream(status, body);

    const response = await proxyPublicRequest(fakeRequest(), ["appointments"], {
      env: ENV,
      fetchImpl,
    });

    expect(response.status).toBe(status);
    expect(await json(response)).toEqual(body);
  });

  it("forwards X-Client-IP only when the proxy is trusted", async () => {
    const trusted = upstream(200, { slots: [] });

    const response = await proxyPublicRequest(
      fakeRequest({ headers: { "x-real-ip": "203.0.113.10" } }),
      ["slots"],
      { env: { ...ENV, TRUSTED_PROXY_IP: "1" }, fetchImpl: trusted.fetchImpl },
    );

    expect(response.status).toBe(200);
    expect(new Headers(trusted.captured[0].init.headers).get("X-Client-IP")).toBe(
      "203.0.113.10",
    );

    const vercel = upstream(200, { slots: [] });
    await proxyPublicRequest(
      fakeRequest({ headers: { "x-real-ip": "203.0.113.11" } }),
      ["slots"],
      { env: { ...ENV, VERCEL: "1" }, fetchImpl: vercel.fetchImpl },
    );
    expect(new Headers(vercel.captured[0].init.headers).get("X-Client-IP")).toBe(
      "203.0.113.11",
    );
  });

  it("omits X-Client-IP when no trusted proxy is configured", async () => {
    const { fetchImpl, captured } = upstream(200, { slots: [] });

    await proxyPublicRequest(
      fakeRequest({ headers: { "x-real-ip": "203.0.113.10" } }),
      ["slots"],
      { env: ENV, fetchImpl },
    );

    expect(new Headers(captured[0].init.headers).has("X-Client-IP")).toBe(false);
  });

  it("forwards the browser user agent capped at 512 characters", async () => {
    const { fetchImpl, captured } = upstream(200, { slots: [] });

    await proxyPublicRequest(
      fakeRequest({ headers: { "user-agent": "u".repeat(600) } }),
      ["slots"],
      { env: ENV, fetchImpl },
    );

    const value = new Headers(captured[0].init.headers).get("X-Client-User-Agent");
    expect(value).toHaveLength(512);
    expect(value).toBe("u".repeat(512));
  });

  it("does not follow an upstream redirect", async () => {
    const fetchImpl = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) => {
        void _input;
        void _init;
        return new Response(null, {
          status: 302,
          headers: { location: "https://elsewhere.example.test/" },
        });
      },
    );

    const response = await proxyPublicRequest(fakeRequest(), ["slots"], {
      env: ENV,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(response.status).toBe(503);
    expect(await json(response)).toEqual({ error: "Онлайн-запись временно недоступна" });
    expect((fetchImpl.mock.calls[0][1] as RequestInit).redirect).toBe("manual");
  });

  it("returns 204 without a body", async () => {
    const { fetchImpl } = upstream(204, null);

    const response = await proxyPublicRequest(fakeRequest(), ["slots"], {
      env: ENV,
      fetchImpl,
    });

    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
  });

  it("returns 503 when the upstream body is not a JSON object", async () => {
    const { fetchImpl } = upstream(200, "plain text", { "content-type": "text/plain" });

    const response = await proxyPublicRequest(fakeRequest(), ["slots"], {
      env: ENV,
      fetchImpl,
    });

    expect(response.status).toBe(503);
  });

  it("rejects a declared body over the 64 KiB cap before reading it", async () => {
    const request = fakeRequest({
      method: "POST",
      headers: { "content-length": String(MAX_REQUEST_BODY_BYTES + 1) },
      body: "{}",
    });
    const { fetchImpl } = upstream(201, {});

    const response = await proxyPublicRequest(request, ["appointments"], {
      env: ENV,
      fetchImpl,
    });

    expect(response.status).toBe(413);
    expect(request.text).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rejects an actual body over the cap when content-length is absent", async () => {
    const request = fakeRequest({
      method: "POST",
      body: `{"x":"${"a".repeat(MAX_REQUEST_BODY_BYTES)}"}`,
    });
    const { fetchImpl } = upstream(201, {});

    const response = await proxyPublicRequest(request, ["appointments"], {
      env: ENV,
      fetchImpl,
    });

    expect(response.status).toBe(413);
    expect(request.text).toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("accepts a body exactly at the cap", async () => {
    const body = "a".repeat(MAX_REQUEST_BODY_BYTES);
    const request = fakeRequest({
      method: "POST",
      headers: { "content-length": String(MAX_REQUEST_BODY_BYTES) },
      body,
    });
    const { fetchImpl } = upstream(201, { ok: true });

    const response = await proxyPublicRequest(request, ["appointments"], {
      env: ENV,
      fetchImpl,
    });

    expect(response.status).toBe(201);
  });

  it("returns 503 when the upstream request throws", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("ECONNREFUSED");
    });

    const response = await proxyPublicRequest(fakeRequest(), ["slots"], {
      env: ENV,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(response.status).toBe(503);
  });
});
