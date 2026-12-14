"use client";

import {
  AdminPageHeader,
  EmptyBlock,
  ErrorBlock,
  LoadingBlock,
  useAdminData,
} from "@/components/admin/admin-ui";
import type { AuditEntry } from "@/lib/admin-types";
import { formatDateTime } from "@/lib/admin-format";

export function AuditClient() {
  const audit = useAdminData<AuditEntry[]>("/api/admin/audit?limit=100");

  return (
    <>
      <AdminPageHeader
        title="Аудит"
        description="Последние 100 действий администраторов. Раздел виден только владельцу; ПДн в журнале маскируются API."
        actions={
          <button type="button" className="admin-btn admin-btn--secondary" onClick={() => audit.reload()}>
            Обновить
          </button>
        }
      />

      {audit.error ? (
        <ErrorBlock message={audit.error} onRetry={audit.reload} />
      ) : audit.loading && !audit.data ? (
        <LoadingBlock label="Загружаем журнал аудита…" />
      ) : (audit.data ?? []).length === 0 ? (
        <EmptyBlock>Журнал пуст.</EmptyBlock>
      ) : (
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>Время</th>
                <th>Администратор</th>
                <th>Действие</th>
                <th>Объект</th>
                <th>Payload</th>
              </tr>
            </thead>
            <tbody>
              {(audit.data ?? []).map((entry) => (
                <tr key={entry.id}>
                  <td className="admin-nowrap text-xs text-muted">{formatDateTime(entry.created_at)}</td>
                  <td className="text-sm">{entry.admin_username ?? `#${entry.admin_id ?? "—"}`}</td>
                  <td className="admin-nowrap text-sm font-semibold">{entry.action}</td>
                  <td className="text-sm">
                    {entry.entity}
                    {entry.entity_id ? <span className="text-muted"> · {entry.entity_id}</span> : null}
                  </td>
                  <td className="min-w-[240px]">
                    {entry.payload ? (
                      <details>
                        <summary className="cursor-pointer text-xs font-semibold text-brand">
                          Показать JSON
                        </summary>
                        <pre className="mt-2 max-w-[520px] overflow-x-auto rounded-lg bg-bg p-2 text-[11px] leading-relaxed">
                          {JSON.stringify(entry.payload, null, 2)}
                        </pre>
                      </details>
                    ) : (
                      <span className="text-xs text-muted">—</span>
                    )}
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
