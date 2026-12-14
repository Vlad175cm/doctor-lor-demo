import type { Metadata } from "next";
import { ScheduleClient } from "@/app/admin/(panel)/schedule-client";

export const metadata: Metadata = { title: "Расписание" };

export default function AdminSchedulePage() {
  return <ScheduleClient />;
}
