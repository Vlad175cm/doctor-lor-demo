import { NextResponse, type NextRequest } from "next/server";
import { clearAdminCookie, isSecureRequest } from "@/lib/admin-cookie";
import { ADMIN_COOKIE, decodeAdminToken } from "@/lib/admin-token";
import { getTrustedClientIp } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_USER_AGENT_LENGTH = 512;
const UPSTREAM_TIMEOUT_MS = 10_000;
const NO_STORE = { "Cache-Control": "no-store" };

function errorResponse(status: number, error: string) {
  return NextResponse.json({ error }, { status, headers: NO_STORE });
}

function buildUpstreamUrl(
  baseUrl: string,
  path: string[],
  search: string,
): string | null {
  if (path.length === 0) {
    return null;
  }

  // Login and logout have dedicated routes; never proxy them through here.
  if (path[0] === "login" || path[0] === "logout") {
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

  return `${baseUrl.replace(/\/+$/, "")}/admin/${segments.join("/")}${search}`;
}

async function proxyRequest(
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> },
) {
  const baseUrl = process.env.API_BASE_URL;
  const internalToken = process.env.API_INTERNAL_TOKEN;

  if (!baseUrl || !internalToken) {
    console.error("[admin-proxy] API_BASE_URL or API_INTERNAL_TOKEN is not configured");
    return errorResponse(503, "API временно недоступен");
  }

  const secure = isSecureRequest(request);
  const token = request.cookies.get(ADMIN_COOKIE)?.value;
  if (!token || !decodeAdminToken(token)) {
    const response = errorResponse(401, "Требуется вход в админ-панель");
    clearAdminCookie(response, secure);
    return response;
  }

  const { path } = await context.params;
  const target = buildUpstreamUrl(baseUrl, path, request.nextUrl.search);
  if (!target) {
    return errorResponse(404, "Not found");
  }

  const headers = new Headers({
    Accept: "application/json",
    "X-Internal-Token": internalToken,
    "X-Client-IP": getTrustedClientIp(request.headers),
    Authorization: `Bearer ${token}`,
  });

  const contentType = request.headers.get("content-type");
  if (contentType) {
    headers.set("Content-Type", contentType);
  }

  const userAgent = request.headers.get("user-agent");
  if (userAgent) {
    headers.set("X-Client-User-Agent", userAgent.slice(0, MAX_USER_AGENT_LENGTH));
  }

  let body: string | undefined;
  if (request.method !== "GET" && request.method !== "HEAD") {
    const text = await request.text();
    body = text || undefined;
  }

  let upstream: Response;
  try {
    upstream = await fetch(target, {
      method: request.method,
      headers,
      body,
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch (error) {
    console.error("[admin-proxy] upstream request failed", error);
    return errorResponse(503, "API временно недоступен");
  }

  if (upstream.status >= 300 && upstream.status < 400) {
    return errorResponse(502, "Некорректный ответ API");
  }

  if (upstream.status === 204) {
    return new NextResponse(null, { status: 204, headers: NO_STORE });
  }

  const text = await upstream.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      const response = errorResponse(
        upstream.status >= 500 ? 502 : upstream.status,
        "Некорректный ответ API",
      );
      if (upstream.status === 401) {
        clearAdminCookie(response, secure);
      }
      return response;
    }
  }

  if (!upstream.ok) {
    const response = NextResponse.json(
      data === null || typeof data !== "object"
        ? { error: "Не удалось выполнить запрос" }
        : data,
      { status: upstream.status, headers: NO_STORE },
    );
    // The JWT is revoked, expired or otherwise rejected by FastAPI: drop it
    // so the browser cannot loop between the panel and the login screen.
    if (upstream.status === 401) {
      clearAdminCookie(response, secure);
    }
    const retryAfter = upstream.headers.get("retry-after");
    if (retryAfter) {
      response.headers.set("Retry-After", retryAfter);
    }
    return response;
  }

  return NextResponse.json(data, { status: upstream.status, headers: NO_STORE });
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> },
) {
  return proxyRequest(request, context);
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> },
) {
  return proxyRequest(request, context);
}

export async function PUT(
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> },
) {
  return proxyRequest(request, context);
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> },
) {
  return proxyRequest(request, context);
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> },
) {
  return proxyRequest(request, context);
}
