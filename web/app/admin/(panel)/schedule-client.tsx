"use client";

import { useMemo, useState } from "react";
import {
  AdminCard,
  AdminPageHeader,
  EmptyBlock,
  ErrorBlock,
  LoadingBlock,
  useAdminData,
} from "@/components/admin/admin-ui";
import { TimeInput } from "@/components/admin/time-input";
import { adminRequest, AdminApiError } from "@/lib/admin-client";
import type { ScheduleException, ScheduleTemplate } from "@/lib/admin-types";
import {
  formatPlainDate,
  hhmm,
  shortWeekdayLabels,
  toApiTime,
  todayInMoscow,
} from "@/lib/admin-format";

type EditableRow = {
  weekday: number;
  start: string;
  end: string;
  lunchStart: string;
  lunchEnd: string;
  active: boolean;
};

const DEFAULT_ROWS: EditableRow[] = shortWeekdayLabels.slice(0, 6).map((_, index) => ({
  weekday: index,
  start: "10:00",
  end: index === 5 ? "16:00" : "19:00",
  lunchStart: "13:00",
  lunchEnd: "13:15",
  active: true,
}));

const initialExceptionForm = {
  date: todayInMoscow(),
  closed: false,
  start: "10:00",
  end: "11:00",
  reason: "",
};

export function ScheduleClient() {
  const [overrides, setOverrides] = useState<Record<number, Partial<EditableRow>>>({});
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const [exceptionForm, setExceptionForm] = useState(initialExceptionForm);
  const [exceptionError, setExceptionError] = useState("");
  const [exceptionNotice, setExceptionNotice] = useState("");
  const [exceptionSaving, setExceptionSaving] = useState(false);

  const template = useAdminData<ScheduleTemplate[]>("/api/admin/schedule/template");
  const exceptions = useAdminData<ScheduleException[]>("/api/admin/schedule/exceptions");

  const rows = useMemo<EditableRow[]>(() => {
    return DEFAULT_ROWS.map((fallback) => {
      const row = template.data?.find((item) => item.weekday === fallback.weekday);
      const base: EditableRow = row
        ? {
            weekday: fallback.weekday,
            start: hhmm(row.start_time) || fallback.start,
            end: hhmm(row.end_time) || fallback.end,
            lunchStart: hhmm(row.lunch_start),
            lunchEnd: hhmm(row.lunch_end),
            active: row.is_active,
          }
        : { ...fallback, active: false };
      return { ...base, ...overrides[fallback.weekday] };
    });
  }, [template.data, overrides]);

  function updateRow(weekday: number, patch: Partial<EditableRow>) {
    setOverrides((current) => ({
      ...current,
      [weekday]: { ...current[weekday], ...patch },
    }));
  }

  async function saveTemplate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setNotice("");

    for (const row of rows) {
      if (!row.active) continue;
      if (!row.start || !row.end || row.end <= row.start) {
        setError(`Проверьте часы работы: ${shortWeekdayLabels[row.weekday]}.`);
        return;
      }
      if (Boolean(row.lunchStart) !== Boolean(row.lunchEnd)) {
        setError(`Обед нужно указать с началом и концом: ${shortWeekdayLabels[row.weekday]}.`);
        return;
      }
      if (row.lunchStart && row.lunchEnd && (row.lunchStart < row.start || row.lunchEnd > row.end)) {
        setError(`Обед должен быть внутри рабочих часов: ${shortWeekdayLabels[row.weekday]}.`);
        return;
      }
    }

    setSaving(true);
    try {
      const updated = await adminRequest<ScheduleTemplate[]>("/api/admin/schedule/template", {
        method: "PUT",
        body: JSON.stringify(
          rows.map((row) => ({
            weekday: row.weekday,
            start_time: toApiTime(row.start),
            end_time: toApiTime(row.end),
            lunch_start: row.lunchStart ? toApiTime(row.lunchStart) : null,
            lunch_end: row.lunchEnd ? toApiTime(row.lunchEnd) : null,
            is_active: row.active,
          })),
        ),
      });
      template.setData(updated);
      setOverrides({});
      setNotice("Шаблон расписания сохранён.");
    } catch (caught) {
      setError(caught instanceof AdminApiError ? caught.message : "Не удалось сохранить расписание.");
    } finally {
      setSaving(false);
    }
  }

  async function createException(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setExceptionError("");
    setExceptionNotice("");

    if (!exceptionForm.date) {
      setExceptionError("Укажите дату.");
      return;
    }
    if (
      !exceptionForm.closed &&
      (!exceptionForm.start || !exceptionForm.end || exceptionForm.end <= exceptionForm.start)
    ) {
      setExceptionError("Конец интервала должен быть позже начала.");
      return;
    }

    setExceptionSaving(true);
    try {
      await adminRequest<ScheduleException>("/api/admin/schedule/exceptions", {
        method: "POST",
        body: JSON.stringify({
          date: exceptionForm.date,
          start_time: exceptionForm.closed ? null : toApiTime(exceptionForm.start),
          end_time: exceptionForm.closed ? null : toApiTime(exceptionForm.end),
          is_closed: exceptionForm.closed,
          reason: exceptionForm.reason.trim() || null,
        }),
      });
      setExceptionNotice("Исключение добавлено.");
      setExceptionForm({ ...initialExceptionForm, date: exceptionForm.date });
      exceptions.reload();
    } catch (caught) {
      setExceptionError(
        caught instanceof AdminApiError ? caught.message : "Не удалось добавить исключение.",
      );
    } finally {
      setExceptionSaving(false);
    }
  }

  async function deleteException(id: number) {
    setExceptionError("");
    setExceptionNotice("");
    try {
      await adminRequest<null>(`/api/admin/schedule/exceptions/${id}`, { method: "DELETE" });
      setExceptionNotice("Исключение удалено.");
      exceptions.reload();
    } catch (caught) {
      setExceptionError(
        caught instanceof AdminApiError ? caught.message : "Не удалось удалить исключение.",
      );
    }
  }

  return (
    <>
      <AdminPageHeader
        title="Расписание"
        description="Шаблон недели, обед и исключения: отпуск, обучение, разовые изменения."
      />

      {template.error ? (
        <ErrorBlock message={template.error} onRetry={template.reload} />
      ) : template.loading && !template.data ? (
        <LoadingBlock label="Загружаем расписание…" />
      ) : (
        <AdminCard className="mb-4">
          <div className="admin-card__head">
            <h2 className="admin-card__title">Шаблон недели</h2>
          </div>
          <form onSubmit={saveTemplate}>
            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>День</th>
                    <th>Работает</th>
                    <th>Начало</th>
                    <th>Конец</th>
                    <th>Обед с</th>
                    <th>Обед до</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.weekday}>
                      <td className="admin-strong">{shortWeekdayLabels[row.weekday]}</td>
                      <td>
                        <label className="admin-checkbox">
                          <input
                            type="checkbox"
                            checked={row.active}
                            aria-label={`${shortWeekdayLabels[row.weekday]}: рабочий день`}
                            onChange={(event) =>
                              updateRow(row.weekday, { active: event.target.checked })
                            }
                          />
                        </label>
                      </td>
                      <td>
                        <TimeInput
                          className="admin-input"
                          style={{ width: 120 }}
                          aria-label={`${shortWeekdayLabels[row.weekday]}: начало`}
                          value={row.start}
                          disabled={!row.active}
                          onChange={(value) => updateRow(row.weekday, { start: value })}
                        />
                      </td>
                      <td>
                        <TimeInput
                          className="admin-input"
                          style={{ width: 120 }}
                          aria-label={`${shortWeekdayLabels[row.weekday]}: конец`}
                          value={row.end}
                          disabled={!row.active}
                          onChange={(value) => updateRow(row.weekday, { end: value })}
                        />
                      </td>
                      <td>
                        <TimeInput
                          className="admin-input"
                          style={{ width: 120 }}
                          aria-label={`${shortWeekdayLabels[row.weekday]}: обед с`}
                          value={row.lunchStart}
                          disabled={!row.active}
                          onChange={(value) => updateRow(row.weekday, { lunchStart: value })}
                        />
                      </td>
                      <td>
                        <TimeInput
                          className="admin-input"
                          style={{ width: 120 }}
                          aria-label={`${shortWeekdayLabels[row.weekday]}: обед до`}
                          value={row.lunchEnd}
                          disabled={!row.active}
                          onChange={(value) => updateRow(row.weekday, { lunchEnd: value })}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {error ? <p className="admin-error mt-3">{error}</p> : null}
            {notice ? <p className="admin-success mt-3">{notice}</p> : null}

            <button type="submit" className="admin-btn admin-btn--primary mt-3" disabled={saving}>
              {saving ? "Сохраняем…" : "Сохранить шаблон"}
            </button>
          </form>
        </AdminCard>
      )}

      <AdminCard>
        <div className="admin-card__head">
          <h2 className="admin-card__title">Исключения</h2>
        </div>

        <form className="admin-inline mb-4" onSubmit={createException}>
          <div className="admin-field">
            <label className="admin-label" htmlFor="exception-date">
              Дата
            </label>
            <input
              id="exception-date"
              type="date"
              className="admin-input"
              value={exceptionForm.date}
              onChange={(event) =>
                setExceptionForm((value) => ({ ...value, date: event.target.value }))
              }
              required
            />
          </div>
          <label className="admin-checkbox mb-2">
            <input
              type="checkbox"
              checked={exceptionForm.closed}
              onChange={(event) =>
                setExceptionForm((value) => ({ ...value, closed: event.target.checked }))
              }
            />
            Закрыть весь день
          </label>
          <div className="admin-field">
            <label className="admin-label" htmlFor="exception-start">
              С
            </label>
            <TimeInput
              id="exception-start"
              className="admin-input"
              value={exceptionForm.start}
              disabled={exceptionForm.closed}
              onChange={(value) =>
                setExceptionForm((previous) => ({ ...previous, start: value }))
              }
            />
          </div>
          <div className="admin-field">
            <label className="admin-label" htmlFor="exception-end">
              До
            </label>
            <TimeInput
              id="exception-end"
              className="admin-input"
              value={exceptionForm.end}
              disabled={exceptionForm.closed}
              onChange={(value) =>
                setExceptionForm((previous) => ({ ...previous, end: value }))
              }
            />
          </div>
          <div className="admin-field">
            <label className="admin-label" htmlFor="exception-reason">
              Причина
            </label>
            <input
              id="exception-reason"
              type="text"
              className="admin-input"
              maxLength={300}
              value={exceptionForm.reason}
              onChange={(event) =>
                setExceptionForm((value) => ({ ...value, reason: event.target.value }))
              }
            />
          </div>
          <button
            type="submit"
            className="admin-btn admin-btn--primary mb-0"
            disabled={exceptionSaving}
          >
            {exceptionSaving ? "Добавляем…" : "Добавить"}
          </button>
        </form>

        {exceptionError ? <p className="admin-error mb-3">{exceptionError}</p> : null}
        {exceptionNotice ? <p className="admin-success mb-3">{exceptionNotice}</p> : null}

        {exceptions.error ? (
          <ErrorBlock message={exceptions.error} onRetry={exceptions.reload} />
        ) : exceptions.loading && !exceptions.data ? (
          <LoadingBlock label="Загружаем исключения…" />
        ) : (exceptions.data ?? []).length === 0 ? (
          <EmptyBlock>Исключений пока нет.</EmptyBlock>
        ) : (
          <div className="admin-list">
            {(exceptions.data ?? []).map((exception) => (
              <div className="admin-list__item" key={exception.id}>
                <span className="text-sm">
                  <strong>{formatPlainDate(exception.date)}</strong>
                  {" · "}
                  {exception.is_closed
                    ? "закрыто"
                    : `${hhmm(exception.start_time)}–${hhmm(exception.end_time)}`}
                  {exception.reason ? ` · ${exception.reason}` : ""}
                </span>
                <button
                  type="button"
                  className="admin-btn admin-btn--danger admin-btn--small"
                  onClick={() => deleteException(exception.id)}
                >
                  Удалить
                </button>
              </div>
            ))}
          </div>
        )}
      </AdminCard>
    </>
  );
}
