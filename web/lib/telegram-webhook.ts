export const MAX_WEBHOOK_BODY_BYTES = 256 * 1024;
export const TELEGRAM_WEBHOOK_UNAVAILABLE_MESSAGE = "Telegram webhook unavailable";

const UPSTREAM_TIMEOUT_MS = 10_000;

export type TelegramWebhookRequest = {
  headers: Headers;
  body?: ReadableStream<Uint8Array> | null;
  text: () => Promise<string>;
};

export type TelegramWebhookEnv = {
  API_BASE_URL?: string;
  API_INTERNAL_TOKEN?: string;
};

export type TelegramWebhookOptions = {
  env?: TelegramWebhookEnv;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

type BodyReadResult =
  | { ok: true; body: string }
  | { ok: false; response: Response };

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Cache-Control": "no-store",
      "Content-Type": "application/json",
    },
  });
}

function unavailable(): Response {
  return jsonResponse(503, { error: TELEGRAM_WEBHOOK_UNAVAILABLE_MESSAGE });
}

export function buildTelegramWebhookUrl(baseUrl: string): string {
  return `${baseUrl.replace(/\/+$/, "")}/internal/telegram/webhook`;
}

export const buildUpstreamUrl = buildTelegramWebhookUrl;

async function readBoundedBody(request: TelegramWebhookRequest): Promise<BodyReadResult> {
  const declaredLength = request.headers.get("content-length");
  if (declaredLength !== null) {
    const length = Number(declaredLength);
    if (!Number.isInteger(length) || length < 0) {
      return { ok: false, response: jsonResponse(400, { error: "Invalid request body" }) };
    }
    if (length > MAX_WEBHOOK_BODY_BYTES) {
      return { ok: false, response: jsonResponse(413, { error: "Request body too large" }) };
    }
  }

  const stream = request.body;
  if (!stream) {
    try {
      const text = await request.text();
      if (text && new TextEncoder().encode(text).byteLength > MAX_WEBHOOK_BODY_BYTES) {
        return { ok: false, response: jsonResponse(413, { error: "Request body too large" }) };
      }
      return { ok: true, body: text };
    } catch {
      return { ok: false, response: jsonResponse(400, { error: "Invalid request body" }) };
    }
  }

  let reader: ReadableStreamDefaultReader<Uint8Array>;
  try {
    reader = stream.getReader();
  } catch {
    return { ok: false, response: jsonResponse(400, { error: "Invalid request body" }) };
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > MAX_WEBHOOK_BODY_BYTES) {
        try {
          await reader.cancel();
        } catch {
          // The stream may already be errored/closed; nothing else to release.
        }
        return { ok: false, response: jsonResponse(413, { error: "Request body too large" }) };
      }
      chunks.push(value);
    }
  } catch {
    try {
      await reader.cancel();
    } catch {
      // Ignore cancellation failures on an already broken stream.
    }
    return { ok: false, response: jsonResponse(400, { error: "Invalid request body" }) };
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Ignore a lock release on a stream that has already been torn down.
    }
  }

  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, body: new TextDecoder().decode(combined) };
}

/**
 * Proxies Telegram updates to FastAPI. The Vercel route is intentionally
 * outside the gate; FastAPI validates the secret header fail-closed. The
 * internal token never leaves the server and the body is streamed with a
 * hard 256 KiB memory bound (an understated/missing Content-Length cannot
 * make the route buffer an oversized update).
 */
export async function proxyTelegramWebhook(
  request: TelegramWebhookRequest,
  options: TelegramWebhookOptions = {},
): Promise<Response> {
  const env = options.env ?? process.env;
  const baseUrl = env.API_BASE_URL;
  const internalToken = env.API_INTERNAL_TOKEN;

  if (!baseUrl || !internalToken) {
    console.error("[telegram-webhook] API_BASE_URL or API_INTERNAL_TOKEN is not configured");
    return unavailable();
  }

  const bodyResult = await readBoundedBody(request);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }

  const headers = new Headers({
    Accept: "application/json",
    "Content-Type": "application/json",
    "X-Internal-Token": internalToken,
  });
  const secret = request.headers.get("x-telegram-bot-api-secret-token");
  if (secret) {
    headers.set("X-Telegram-Bot-Api-Secret-Token", secret);
  }

  const fetchFn = options.fetchImpl ?? fetch;
  let upstream: Response;
  try {
    upstream = await fetchFn(buildTelegramWebhookUrl(baseUrl), {
      method: "POST",
      headers,
      body: bodyResult.body,
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(options.timeoutMs ?? UPSTREAM_TIMEOUT_MS),
    });
  } catch (error) {
    console.error("[telegram-webhook] upstream request failed", error);
    return unavailable();
  }

  if (upstream.status >= 300 && upstream.status < 400) {
    return unavailable();
  }
  if (upstream.status === 204) {
    return new Response(null, {
      status: 204,
      headers: { "Cache-Control": "no-store" },
    });
  }

  let text: string;
  try {
    text = await upstream.text();
  } catch {
    return unavailable();
  }

  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      return unavailable();
    }
  }

  return jsonResponse(upstream.status, data);
}
