import type { Metadata } from "next";
import { NotificationsClient } from "@/app/admin/(panel)/notifications-client";

export const metadata: Metadata = { title: "Уведомления" };

export default function AdminNotificationsPage() {
  return <NotificationsClient />;
}
