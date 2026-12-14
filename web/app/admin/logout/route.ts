import { NextResponse, type NextRequest } from "next/server";
import { clearAdminCookie, isSecureRequest } from "@/lib/admin-cookie";
import { adminLoginPath, getAdminEntryPath } from "@/lib/admin-path";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * No-JS logout fallback. Reached only through the secret entry path
 * (`<entry>/logout`), which proxy.ts rewrites to `/admin/logout`; a direct
 * `/admin/logout` request is rejected with 404 like every other /admin path.
 */
export async function GET(request: NextRequest) {
  const response = NextResponse.redirect(
    new URL(adminLoginPath(getAdminEntryPath()), request.nextUrl.origin),
    { status: 303 },
  );
  response.headers.set("Cache-Control", "no-store");
  clearAdminCookie(response, isSecureRequest(request));
  return response;
}
