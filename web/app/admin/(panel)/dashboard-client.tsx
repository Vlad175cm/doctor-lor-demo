"use client";

import Link from "next/link";
import { AdminPageHeader, AdminCard, ErrorBlock, LoadingBlock, useAdminData } from "@/components/admin/admin-ui";
import type { DashboardData } from "@/lib/admin-types";

const statusLabels: Record<string, string> = {
  confirmed: "Подтверждены",
  cancelled: "Отменены",
  completed: "Завершены",
  no_show: "Не пришли",
};

const quickLinks = [
  { path: "/calendar", label: "Календарь дня", hint: "Свободные окна и записи" },
  { path: "/appointments", label: "Все записи", hint: "Фильтры, перенос, статусы" },
  { path: "/schedule", label: "Расписание", hint: "Шаблон недели и исключения" },
  { path: "/services", label: "Услуги и цены", hint: "Прайс и онлайн-доступность" },
];

export function DashboardClient({ basePath }: { basePath: string }) {
  const { data, error, loading, reload } = useAdminData<DashboardData>("/api/admin/dashboard");

  return (
    <>
      <AdminPageHeader
        title="Обзор"
        description="Сводка по записям и быстрые переходы в разделы панели."
        actions={
          <Link href={`${basePath}/appointments`} className="admin-btn admin-btn--primary">
            Добавить запись
          </Link>
        }
      />

      {error ? <ErrorBlock message={error} onRetry={reload} /> : null}
      {loading && !data ? <LoadingBlock /> : null}

      {data ? (
        <>
          <div className="admin-grid admin-grid--cards">
            <div className="admin-stat" data-testid="dashboard-card-today">
              <span className="admin-stat__value">{data.today}</span>
              <span className="admin-stat__label">Записей сегодня</span>
            </div>
            <div className="admin-stat" data-testid="dashboard-card-week">
              <span className="admin-stat__value">{data.week}</span>
              <span className="admin-stat__label">Записей за 7 дней</span>
            </div>
            <div className="admin-stat" data-testid="dashboard-card-upcoming">
              <span className="admin-stat__value">{data.upcoming}</span>
              <span className="admin-stat__label">Предстоящих подтверждённых</span>
            </div>
            <div className="admin-stat" data-testid="dashboard-card-cancelled">
              <span className="admin-stat__value">{data.cancelled}</span>
              <span className="admin-stat__label">Отмен за 7 дней</span>
            </div>
          </div>

          <div className="mt-4 grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
            <AdminCard className="min-w-0">
              <div className="admin-card__head">
                <h2 className="admin-card__title">Статусы записей</h2>
              </div>
              <div className="admin-list">
                {Object.entries(data.by_status).map(([status, count]) => (
                  <div className="admin-list__item" key={status}>
                    <span>{statusLabels[status] ?? status}</span>
                    <span className="admin-strong">{count}</span>
                  </div>
                ))}
                {Object.keys(data.by_status).length === 0 ? (
                  <p className="admin-muted text-sm">Пока нет записей.</p>
                ) : null}
              </div>
            </AdminCard>

            <AdminCard className="min-w-0">
              <div className="admin-card__head">
                <h2 className="admin-card__title">Быстрые переходы</h2>
              </div>
              <div className="admin-list">
                {quickLinks.map((link) => (
                  <Link
                    key={link.path}
                    href={`${basePath}${link.path}`}
                    className="admin-list__item no-underline transition-colors hover:border-brand/40"
                  >
                    <span>
                      <span className="block text-sm font-semibold text-ink">{link.label}</span>
                      <span className="block text-xs text-muted">{link.hint}</span>
                    </span>
                    <span aria-hidden="true" className="text-brand">
                      →
                    </span>
                  </Link>
                ))}
              </div>
            </AdminCard>
          </div>
        </>
      ) : null}
    </>
  );
}
