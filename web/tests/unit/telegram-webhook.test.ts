import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST as webhookPOST } from "../../app/api/telegram/webhook/route";
import {
  buildTelegramWebhookUrl,
  MAX_WEBHOOK_BODY_BYTES,
  proxyTelegramWebhook,
  TELEGRAM_WEBHOOK_UNAVAILABLE_MESSAGE,
  type TelegramWebhookRequest,
} from "../../lib/telegram-webhook";

const ENV = {
  API_BASE_URL: "https://api.example.test/",
  API_INTERNAL_TOKEN: "internal-token",
};

const encoder = new TextEncoder();

type Captured = { url: string; init: RequestInit };

function streamFromChunks(chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  let index = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (index >= chunks.length) {
        controller.close();
        return;
      }
      controller.enqueue(chunks[index]);
      index += 1;
    },
  });
}

function fakeRequest({
  headers = {},
  body = '{"update_id":1}',
  bodyStream,
}: {
  headers?: Record<string, string>;
  body?: string;
  bodyStream?: ReadableStream<Uint8Array> | null;
} = {}): TelegramWebhookRequest & { text: ReturnType<typeof vi.fn> } {
  const text = vi.fn(async () => body);
  return {
    headers: new Headers(headers),
    body:
      bodyStream !== undefined
        ? bodyStream
        : streamFromChunks(body ? [encoder.encode(body)] : []),
    text,
  };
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

async function expectUnavailable(response: Response): Promise<void> {
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({
    error: TELEGRAM_WEBHOOK_UNAVAILABLE_MESSAGE,
  });
  expect(response.headers.get("cache-control")).toBe("no-store");
}

describe("buildTelegramWebhookUrl", () => {
  it("builds the internal FastAPI webhook URL", () => {
    expect(buildTelegramWebhookUrl("https://api.example.test/")).toBe(
      "https://api.example.test/internal/telegram/webhook",
    );
    expect(buildTelegramWebhookUrl("https://api.example.test///")).toBe(
      "https://api.example.test/internal/telegram/webhook",
    );
  });
});

describe("proxyTelegramWebhook", () => {
  it("returns 503 without reading the body or calling upstream when the API env is missing", async () => {
    const fetchImpl = vi.fn();
    const request = fakeRequest();
    const response = await proxyTelegramWebhook(request, {
      env: {},
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    await expectUnavailable(response);
    expect(request.text).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("forwards the body, internal token and Telegram secret header", async () => {
    const { fetchImpl, captured } = upstream(200, { ok: true });
    const request = fakeRequest({
      headers: { "x-telegram-bot-api-secret-token": "tg-secret" },
      body: '{"update_id":42}',
    });

    const response = await proxyTelegramWebhook(request, { env: ENV, fetchImpl });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(captured).toHaveLength(1);
    expect(captured[0].url).toBe("https://api.example.test/internal/telegram/webhook");
    expect(captured[0].init.method).toBe("POST");
    expect(captured[0].init.body).toBe('{"update_id":42}');
    expect(captured[0].init.cache).toBe("no-store");
    expect(captured[0].init.redirect).toBe("manual");
    const headers = new Headers(captured[0].init.headers);
    expect(headers.get("Content-Type")).toBe("application/json");
    expect(headers.get("X-Internal-Token")).toBe("internal-token");
    expect(headers.get("X-Telegram-Bot-Api-Secret-Token")).toBe("tg-secret");
  });

  it("reassembles chunked streamed bodies under the cap", async () => {
    const { fetchImpl, captured } = upstream(200, { ok: true });
    const request = fakeRequest({
      bodyStream: streamFromChunks([
        encoder.encode('{"update'),
        encoder.encode('_id":5}'),
      ]),
    });

    const response = await proxyTelegramWebhook(request, { env: ENV, fetchImpl });

    expect(response.status).toBe(200);
    expect(captured[0].init.body).toBe('{"update_id":5}');
  });

  it("omits the Telegram secret header when the request does not send one", async () => {
    const { fetchImpl, captured } = upstream(200, { ok: true });

    await proxyTelegramWebhook(fakeRequest(), { env: ENV, fetchImpl });

    const headers = new Headers(captured[0].init.headers);
    expect(headers.has("X-Telegram-Bot-Api-Secret-Token")).toBe(false);
  });

  it.each([
    [200, { ok: true }],
    [401, { detail: "Invalid Telegram webhook secret" }],
    [400, { detail: "Bad update" }],
  ])("passes through upstream status %i and JSON body", async (status, body) => {
    const { fetchImpl } = upstream(status, body);

    const response = await proxyTelegramWebhook(fakeRequest(), { env: ENV, fetchImpl });

    expect(response.status).toBe(status);
    expect(await response.json()).toEqual(body);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("returns 204 without a body", async () => {
    const { fetchImpl } = upstream(204, null);

    const response = await proxyTelegramWebhook(fakeRequest(), { env: ENV, fetchImpl });

    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("rejects an oversized declared body before reading it", async () => {
    const request = fakeRequest({
      headers: { "content-length": String(MAX_WEBHOOK_BODY_BYTES + 1) },
    });
    const { fetchImpl } = upstream(200, { ok: true });

    const response = await proxyTelegramWebhook(request, { env: ENV, fetchImpl });

    expect(response.status).toBe(413);
    expect(request.text).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rejects an actual body over the cap when content-length is absent", async () => {
    const request = fakeRequest({ body: "a".repeat(MAX_WEBHOOK_BODY_BYTES + 1) });
    const { fetchImpl } = upstream(200, { ok: true });

    const response = await proxyTelegramWebhook(request, { env: ENV, fetchImpl });

    expect(response.status).toBe(413);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("cancels a chunked oversized body stream without reading it all", async () => {
    let produced = 0;
    let cancelled = false;
    const chunk = new Uint8Array(64 * 1024).fill(0x61);
    const bodyStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (produced >= 20) {
          controller.close();
          return;
        }
        produced += 1;
        controller.enqueue(chunk);
      },
      cancel() {
        cancelled = true;
      },
    });
    const request = fakeRequest({ bodyStream });
    const { fetchImpl } = upstream(200, { ok: true });

    const response = await proxyTelegramWebhook(request, { env: ENV, fetchImpl });

    expect(response.status).toBe(413);
    expect(cancelled).toBe(true);
    expect(produced).toBeLessThan(20);
    expect(produced).toBeLessThanOrEqual(7);
    expect(request.text).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rejects an understated content-length once the streamed body exceeds the cap", async () => {
    const bodyStream = streamFromChunks([
      new Uint8Array(200 * 1024).fill(0x61),
      new Uint8Array(100 * 1024).fill(0x62),
    ]);
    const request = fakeRequest({
      headers: { "content-length": "10" },
      bodyStream,
    });
    const { fetchImpl } = upstream(200, { ok: true });

    const response = await proxyTelegramWebhook(request, { env: ENV, fetchImpl });

    expect(response.status).toBe(413);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("returns 400 without calling upstream when the request body stream fails", async () => {
    const bodyStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.error(new Error("request stream failed"));
      },
    });
    const { fetchImpl } = upstream(200, { ok: true });

    const response = await proxyTelegramWebhook(
      fakeRequest({ bodyStream }),
      { env: ENV, fetchImpl },
    );

    expect(response.status).toBe(400);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("returns 503 when the upstream request times out", async () => {
    const hangingFetch = vi.fn(
      (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal;
          if (!signal) {
            return;
          }
          if (signal.aborted) {
            reject(signal.reason ?? new Error("Aborted"));
            return;
          }
          signal.addEventListener(
            "abort",
            () => reject(signal.reason ?? new Error("Aborted")),
            { once: true },
          );
        }),
    );

    const response = await proxyTelegramWebhook(fakeRequest(), {
      env: ENV,
      fetchImpl: hangingFetch as unknown as typeof fetch,
      timeoutMs: 15,
    });

    await expectUnavailable(response);
    expect(hangingFetch).toHaveBeenCalledTimes(1);
  });

  it("returns 503 on network errors, upstream redirects and non-JSON responses", async () => {
    const throwingFetch = vi.fn(async () => {
      throw new Error("ECONNREFUSED");
    });
    const networkResponse = await proxyTelegramWebhook(fakeRequest(), {
      env: ENV,
      fetchImpl: throwingFetch as unknown as typeof fetch,
    });
    await expectUnavailable(networkResponse);

    const redirect = upstream(302, { location: "https://elsewhere.test" });
    const redirectResponse = await proxyTelegramWebhook(fakeRequest(), {
      env: ENV,
      fetchImpl: redirect.fetchImpl,
    });
    await expectUnavailable(redirectResponse);

    const nonJsonFetch = vi.fn(async () =>
      new Response("not json", {
        status: 200,
        headers: { "content-type": "text/plain" },
      }),
    );
    const nonJsonResponse = await proxyTelegramWebhook(fakeRequest(), {
      env: ENV,
      fetchImpl: nonJsonFetch as unknown as typeof fetch,
    });
    await expectUnavailable(nonJsonResponse);
  });

  it("returns 503 when reading the upstream body fails", async () => {
    const failingBodyFetch = vi.fn(async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.error(new Error("upstream body failed"));
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );

    const response = await proxyTelegramWebhook(fakeRequest(), {
      env: ENV,
      fetchImpl: failingBodyFetch as unknown as typeof fetch,
    });

    await expectUnavailable(response);
  });
});

describe("POST /api/telegram/webhook", () => {
  const originalBase = process.env.API_BASE_URL;
  const originalToken = process.env.API_INTERNAL_TOKEN;

  beforeEach(() => {
    process.env.API_BASE_URL = ENV.API_BASE_URL;
    process.env.API_INTERNAL_TOKEN = ENV.API_INTERNAL_TOKEN;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    if (originalBase === undefined) delete process.env.API_BASE_URL;
    else process.env.API_BASE_URL = originalBase;
    if (originalToken === undefined) delete process.env.API_INTERNAL_TOKEN;
    else process.env.API_INTERNAL_TOKEN = originalToken;
  });

  it("proxies a webhook request without gate auth", async () => {
    const { fetchImpl, captured } = upstream(200, { ok: true });
    vi.stubGlobal("fetch", fetchImpl);
    const request = new NextRequest("http://localhost/api/telegram/webhook", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-telegram-bot-api-secret-token": "tg-secret",
      },
      body: JSON.stringify({ update_id: 7 }),
    });

    const response = await webhookPOST(request);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(captured[0].url).toBe("https://api.example.test/internal/telegram/webhook");
    const headers = new Headers(captured[0].init.headers);
    expect(headers.get("X-Internal-Token")).toBe("internal-token");
    expect(headers.get("X-Telegram-Bot-Api-Secret-Token")).toBe("tg-secret");
  });

  it("returns 503 when the API env is missing", async () => {
    delete process.env.API_BASE_URL;
    delete process.env.API_INTERNAL_TOKEN;
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const response = await webhookPOST(
      new NextRequest("http://localhost/api/telegram/webhook", {
        method: "POST",
        body: "{}",
      }),
    );

    expect(response.status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
