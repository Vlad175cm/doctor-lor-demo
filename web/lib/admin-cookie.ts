import type { NextResponse } from "next/server";
import { ADMIN_COOKIE, ADMIN_SESSION_SECONDS } from "@/lib/admin-token";

export type CookieRequest = {
  nextUrl: { protocol: string };
  headers: Headers;
};

/** Cookies are Secure on HTTPS and behind a TLS-terminating proxy. */
export function isSecureRequest(request: CookieRequest): boolean {
  return (
    request.nextUrl.protocol === "https:" ||
    request.headers.get("x-forwarded-proto") === "https"
  );
}

export function setAdminCookie(
  response: NextResponse,
  token: string,
  secure: boolean,
): void {
  response.cookies.set({
    name: ADMIN_COOKIE,
    value: token,
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: ADMIN_SESSION_SECONDS,
  });
}

/** Deletes the HttpOnly JWT even when the upstream rejected it. */
export function clearAdminCookie(response: NextResponse, secure: boolean): void {
  response.cookies.set({
    name: ADMIN_COOKIE,
    value: "",
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: 0,
    expires: new Date(0),
  });
}
