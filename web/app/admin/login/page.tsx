import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AdminLoginForm } from "@/app/admin/login/login-form";
import { isAdminLoggedIn } from "@/lib/admin";
import { adminHomePath, getAdminEntryPath } from "@/lib/admin-path";

export const metadata: Metadata = {
  title: "Вход в админ-панель",
  description: "Служебный вход в панель управления кабинетом «Доктор ЛОР».",
};

export default async function AdminLoginPage() {
  const basePath = getAdminEntryPath();
  if (await isAdminLoggedIn()) {
    redirect(adminHomePath(basePath));
  }

  return (
    <main className="flex flex-1 items-center justify-center px-4 py-10 sm:py-16">
      <div className="card w-full max-w-md p-6 sm:p-10">
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-brand">
          Доктор ЛОР
        </p>
        <h1 className="mt-3 text-3xl leading-tight text-ink sm:text-4xl">Админ-панель</h1>
        <p className="mt-3 text-sm leading-relaxed text-muted">
          Вход для сотрудников кабинета. Публичный пароль сайта не даёт доступа к панели.
        </p>

        <AdminLoginForm basePath={basePath} />
      </div>
    </main>
  );
}
