import { getTrustedClientIpOrNull } from "@/lib/rate-limit";

export const MAX_REQUEST_BODY_BYTES = 64 * 1024;
export const PUBLIC_PROXY_UNAVAILABLE_MESSAGE = "Онлайн-запись временно недоступна";

const MAX_USER_AGENT_LENGTH = 512;
const UPSTREAM_TIMEOUT_MS = 10_000;

export type ProxyRequestLike = {
  method: string;
  url: string;
  headers: Headers;
  text: () => Promise<string>;
};

export type PublicProxyEnv = {
  API_BASE_URL?: string;
  API_INTERNAL_TOKEN?: string;
  VERCEL?: string;
  TRUSTED_PROXY_IP?: string;
};

export type PublicProxyOptions = {
  env?: PublicProxyEnv;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

function jsonError(status: number, error: string): Response {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: {
      "Cache-Control": "no-store",
      "Content-Type": "application/json",
    },
  });
}

function unavailable(): Response {
  return jsonError(503, PUBLIC_PROXY_UNAVAILABLE_MESSAGE);
}

/**
 * Only forwards under `/public/…`. The internal token stays server-side and
 * the browser never learns the API origin. Path segments are validated so a
 * crafted URL cannot climb out of the public namespace.
 */
export function buildUpstreamUrl(
  baseUrl: string,
  path: string[],
  search: string,
): string | null {
  if (path.length === 0) {
    return null;
  }

  const segments: string[] = [];
  for (const segment of path) {
    if (
      !segment ||
      segment === "." ||
      segment === ".." ||
      segment.includes("/") ||
      segment.includes("\\")
    ) {
      return null;
    }
    segments.push(encodeURIComponent(segment));
  }

  return `${baseUrl.replace(/\/+$/, "")}/public/${segments.join("/")}${search}`;
}

export async function proxyPublicRequest(
  request: ProxyRequestLike,
  path: string[],
  options: PublicProxyOptions = {},
): Promise<Response> {
  const env = options.env ?? process.env;
  const baseUrl = env.API_BASE_URL;
  const internalToken = env.API_INTERNAL_TOKEN;

  if (!baseUrl || !internalToken) {
    console.error("[public-proxy] API_BASE_URL or API_INTERNAL_TOKEN is not configured");
    return unavailable();
  }

  const search = new URL(request.url).search;
  const target = buildUpstreamUrl(baseUrl, path, search);
  if (!target) {
    return jsonError(404, "Not found");
  }

  const headers = new Headers({
    Accept: "application/json",
    "X-Internal-Token": internalToken,
  });

  const clientIp = getTrustedClientIpOrNull(request.headers, {
    vercel: env.VERCEL === "1",
    trustProxy: env.TRUSTED_PROXY_IP === "1",
  });
  if (clientIp) {
    headers.set("X-Client-IP", clientIp);
  }

  const contentType = request.headers.get("content-type");
  if (contentType) {
    headers.set("Content-Type", contentType);
  }

  const userAgent = request.headers.get("user-agent");
  if (userAgent) {
    headers.set("X-Client-User-Agent", userAgent.slice(0, MAX_USER_AGENT_LENGTH));
  }

  let body: string | undefined;
  if (request.method === "POST") {
    const declaredLength = request.headers.get("content-length");
    if (declaredLength !== null) {
      const length = Number(declaredLength);
      if (!Number.isInteger(length) || length < 0) {
        return jsonError(400, "Invalid request body");
      }
      // Reject an oversized payload before touching the stream.
      if (length > MAX_REQUEST_BODY_BYTES) {
        return jsonError(413, "Request body too large");
      }
    }

    try {
      const text = await request.text();
      if (text && new TextEncoder().encode(text).byteLength > MAX_REQUEST_BODY_BYTES) {
        return jsonError(413, "Request body too large");
      }
      body = text || undefined;
    } catch {
      return jsonError(400, "Invalid request body");
    }
  }

  const fetchFn = options.fetchImpl ?? fetch;
  let upstream: Response;
  try {
    upstream = await fetchFn(target, {
      method: request.method,
      headers,
      body,
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(options.timeoutMs ?? UPSTREAM_TIMEOUT_MS),
    });
  } catch (error) {
    console.error("[public-proxy] upstream request failed", error);
    return unavailable();
  }

  // Redirects are not part of the public contract; never follow one.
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

  let data: unknown;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    return unavailable();
  }

  if (data === null || typeof data !== "object") {
    return unavailable();
  }

  return new Response(JSON.stringify(data), {
    status: upstream.status,
    headers: {
      "Cache-Control": "no-store",
      "Content-Type": "application/json",
    },
  });
}
