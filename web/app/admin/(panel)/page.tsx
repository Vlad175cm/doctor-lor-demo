import type { Metadata } from "next";
import { DashboardClient } from "@/app/admin/(panel)/dashboard-client";
import { getAdminEntryPath } from "@/lib/admin-path";

export const metadata: Metadata = { title: "Обзор" };

export default function AdminDashboardPage() {
  return <DashboardClient basePath={getAdminEntryPath()} />;
}
