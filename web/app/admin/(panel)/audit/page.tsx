import type { Metadata } from "next";
import { AuditClient } from "@/app/admin/(panel)/audit-client";
import { requireOwner } from "@/lib/admin";

export const metadata: Metadata = { title: "Аудит" };

export default async function AdminAuditPage() {
  await requireOwner();
  return <AuditClient />;
}
