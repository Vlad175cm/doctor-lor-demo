import { NextResponse, type NextRequest } from "next/server";
import { getAdminEntryPath } from "@/lib/admin-path";
import { GATE_COOKIE, verifyGateToken } from "@/lib/gate";
import { isStrongSessionSecret } from "@/lib/gate-config";

/**
 * Next.js 16 renamed Middleware to Proxy. It still runs before every matched
 * request, including server components and route handlers.
 */

const ADMIN_REWRITE_HEADER = "x-admin-entry-rewrite";
const ADMIN_REWRITE_SCOPE = "admin-entry:";
const encoder = new TextEncoder();

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function signAdminRewrite(pathname: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(`${ADMIN_REWRITE_SCOPE}${pathname}`),
  );
  return toBase64Url(new Uint8Array(signature));
}

/**
 * A header alone could be spoofed by a direct request to `/admin`. The value
 * is therefore an HMAC of the rewritten path, signed with the server-only
 * gate secret, so only our own rewrite can mark the request as internal.
 */
async function isInternalAdminRewrite(
  request: NextRequest,
  pathname: string,
  secret: string | undefined,
): Promise<boolean> {
  if (!isStrongSessionSecret(secret)) {
    return false;
  }

  const provided = request.headers.get(ADMIN_REWRITE_HEADER);
  if (!provided || provided.length > 128) {
    return false;
  }

  const expected = await signAdminRewrite(pathname, secret);
  if (provided.length !== expected.length) {
    return false;
  }

  let difference = 0;
  for (let index = 0; index < expected.length; index += 1) {
    difference |= provided.charCodeAt(index) ^ expected.charCodeAt(index);
  }
  return difference === 0;
}

function notFound(): NextResponse {
  return new NextResponse("Not Found", {
    status: 404,
    headers: {
      "cache-control": "no-store",
      "content-type": "text/plain; charset=utf-8",
    },
  });
}

export async function proxy(request: NextRequest) {
  const secret = process.env.DEMO_SESSION_SECRET;
  const pathname = request.nextUrl.pathname;
  const adminEntryPath = getAdminEntryPath();
  const isAdminRoute = pathname === "/admin" || pathname.startsWith("/admin/");
  const isAdminEntry =
    Boolean(adminEntryPath) &&
    (pathname === adminEntryPath || pathname.startsWith(`${adminEntryPath}/`));

  // Direct requests to the real route never reach the gate or the login form.
  // Only an internal rewrite of the secret entry path carries a valid marker.
  if (
    isAdminRoute &&
    !(await isInternalAdminRewrite(request, pathname, secret))
  ) {
    return notFound();
  }

  const token = request.cookies.get(GATE_COOKIE)?.value;
  const gateSecret = isStrongSessionSecret(secret) ? secret : null;
  const hasGateSession =
    gateSecret !== null &&
    Boolean(token) &&
    (await verifyGateToken(token, gateSecret));

  if (!hasGateSession) {
    const gateUrl = request.nextUrl.clone();
    gateUrl.pathname = "/gate";
    gateUrl.search = "";
    return NextResponse.redirect(gateUrl);
  }

  if (isAdminEntry && gateSecret) {
    const destination = request.nextUrl.clone();
    destination.pathname = `/admin${pathname.slice(adminEntryPath.length)}`;

    const requestHeaders = new Headers(request.headers);
    requestHeaders.set(
      ADMIN_REWRITE_HEADER,
      await signAdminRewrite(destination.pathname, gateSecret),
    );

    return NextResponse.rewrite(destination, {
      request: { headers: requestHeaders },
    });
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    // Everything except the gate, the gate API, the Telegram webhook proxy,
    // Next.js assets, static images, the favicon and robots.txt.
    "/((?!gate(?:/|$)|api/gate(?:/|$)|api/telegram/webhook(?:/|$)|_next/|images/|favicon.ico|icon.png|apple-icon.png|robots.txt).*)",
  ],
};
