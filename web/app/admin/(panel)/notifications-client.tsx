"use client";

import {
  AdminPageHeader,
  EmptyBlock,
  ErrorBlock,
  LoadingBlock,
  useAdminData,
} from "@/components/admin/admin-ui";
import type { AdminNotification } from "@/lib/admin-types";
import {
  channelLabels,
  formatDateTime,
  formatPlainDate,
  notificationDeliveryText,
  notificationKindLabels,
  notificationStatusLabels,
} from "@/lib/admin-format";

function statusClass(status: AdminNotification["status"]): string {
  switch (status) {
    case "sent":
      return "admin-badge admin-badge--sent";
    case "failed":
      return "admin-badge admin-badge--failed";
    case "planned":
      return "admin-badge admin-badge--planned";
    case "sending":
      return "admin-badge admin-badge--sending";
    case "mock_planned":
    case "mock_sent":
      return "admin-badge admin-badge--mock";
    default:
      return "admin-badge admin-badge--neutral";
  }
}

function deliveryCell(item: AdminNotification) {
  const delivery = notificationDeliveryText(item);
  return (
    <td className="min-w-[200px] text-xs text-muted">
      <div className="break-words">{delivery.primary}</div>
      {delivery.attempts ? <div className="mt-0.5">{delivery.attempts}</div> : null}
      {delivery.error ? (
        <div className="mt-0.5 break-words font-medium text-red-700">
          {delivery.error}
        </div>
      ) : null}
    </td>
  );
}

export function NotificationsClient() {
  const notifications = useAdminData<AdminNotification[]>("/api/admin/notifications?limit=100");

  return (
    <>
      <AdminPageHeader
        title="Уведомления"
        description="Журнал уведомлений Telegram: подтверждения, напоминания и новые записи. SMS, email и MAX не подключены. В журнале нет ФИО и телефонов пациентов."
        actions={
          <button
            type="button"
            className="admin-btn admin-btn--secondary"
            onClick={() => notifications.reload()}
          >
            Обновить
          </button>
        }
      />

      {notifications.error ? (
        <ErrorBlock message={notifications.error} onRetry={notifications.reload} />
      ) : notifications.loading && !notifications.data ? (
        <LoadingBlock label="Загружаем журнал…" />
      ) : (notifications.data ?? []).length === 0 ? (
        <EmptyBlock>Журнал пуст: записи ещё не создавались.</EmptyBlock>
      ) : (
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>Создано</th>
                <th>Запись</th>
                <th>Приём</th>
                <th>Канал</th>
                <th>Событие</th>
                <th>Статус</th>
                <th>Запланировано</th>
                <th>Отправлено / ошибка</th>
                <th>Превью</th>
              </tr>
            </thead>
            <tbody>
              {(notifications.data ?? []).map((item) => (
                <tr key={item.id}>
                  <td className="admin-nowrap text-xs text-muted">{formatDateTime(item.created_at)}</td>
                  <td className="admin-nowrap">
                    <span className="admin-code">{item.appointment_public_id.slice(0, 8)}…</span>
                  </td>
                  <td className="admin-nowrap text-sm">{formatPlainDate(item.appointment_date)}</td>
                  <td className="text-sm">{channelLabels[item.channel]}</td>
                  <td className="text-sm">{notificationKindLabels[item.kind]}</td>
                  <td>
                    <span className={statusClass(item.status)}>
                      {notificationStatusLabels[item.status]}
                    </span>
                  </td>
                  <td className="admin-nowrap text-xs text-muted">
                    {item.scheduled_at ? formatDateTime(item.scheduled_at) : "—"}
                  </td>
                  {deliveryCell(item)}
                  <td className="min-w-[200px] text-xs text-muted">
                    {item.payload_preview || "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
