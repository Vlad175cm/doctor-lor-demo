import type { Metadata } from "next";
import { AppointmentsClient } from "@/app/admin/(panel)/appointments-client";
import { todayInMoscow } from "@/lib/admin-format";

export const metadata: Metadata = { title: "Записи" };

export default async function AdminAppointmentsPage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string | string[] }>;
}) {
  const params = await searchParams;
  const candidate = typeof params.date === "string" ? params.date : "";
  const initialDate = /^\d{4}-\d{2}-\d{2}$/.test(candidate) ? candidate : todayInMoscow();
  return <AppointmentsClient initialDate={initialDate} defaultAll={!candidate} />;
}
