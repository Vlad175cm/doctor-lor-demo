import type { Metadata } from "next";
import { UsersClient } from "@/app/admin/(panel)/users-client";
import { requireOwner } from "@/lib/admin";

export const metadata: Metadata = { title: "Пользователи" };

export default async function AdminUsersPage() {
  await requireOwner();
  return <UsersClient />;
}
