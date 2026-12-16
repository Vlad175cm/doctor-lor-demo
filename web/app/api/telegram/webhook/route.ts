import type { NextRequest } from "next/server";
import { proxyTelegramWebhook } from "@/lib/telegram-webhook";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  return proxyTelegramWebhook(request);
}
