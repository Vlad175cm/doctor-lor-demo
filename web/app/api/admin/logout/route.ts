import { NextResponse, type NextRequest } from "next/server";
import { clearAdminCookie, isSecureRequest } from "@/lib/admin-cookie";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const response = NextResponse.json(
    { ok: true },
    { status: 200, headers: { "Cache-Control": "no-store" } },
  );
  clearAdminCookie(response, isSecureRequest(request));
  return response;
}
