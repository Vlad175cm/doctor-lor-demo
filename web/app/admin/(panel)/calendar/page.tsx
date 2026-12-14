import type { Metadata } from "next";
import { CalendarClient } from "@/app/admin/(panel)/calendar-client";
import { getAdminEntryPath } from "@/lib/admin-path";

export const metadata: Metadata = { title: "Календарь" };

export default function AdminCalendarPage() {
  return <CalendarClient basePath={getAdminEntryPath()} />;
}
