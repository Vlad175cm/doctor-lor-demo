import type { Metadata } from "next";
import { AdminShell } from "@/components/admin/admin-shell";
import { requireAdmin } from "@/lib/admin";
import { getAdminEntryPath } from "@/lib/admin-path";
import "../admin.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: {
    default: "Админ-панель",
    template: "%s — Админ-панель «Доктор ЛОР»",
  },
};

export default async function AdminPanelLayout({ children }: { children: React.ReactNode }) {
  const session = await requireAdmin();
  const basePath = getAdminEntryPath();
  return (
    <AdminShell initialUser={session.user} basePath={basePath}>
      {children}
    </AdminShell>
  );
}
