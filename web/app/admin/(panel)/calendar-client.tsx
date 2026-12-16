"use client";

import Link from "next/link";
import { useState } from "react";
import {
  AdminCard,
  AdminPageHeader,
  EmptyBlock,
  ErrorBlock,
  LoadingBlock,
  StatusBadge,
  useAdminData,
} from "@/components/admin/admin-ui";
import { TimeInput } from "@/components/admin/time-input";
import { adminRequest, AdminApiError } from "@/lib/admin-client";
import { resolveCalendarDay } from "@/lib/admin-calendar";
import type { AdminAppointment, ScheduleException, ScheduleTemplate } from "@/lib/admin-types";
import {
  addDays,
  apiWeekday,
  formatPrice,
  formatPlainDate,
  formatTime,
  hhmm,
  minutesToHhmm,
  toApiTime,
  todayInMoscow,
  weekdayLabels,
} from "@/lib/admin-format";

const initialBlockForm = { start: "10:00", end: "12:00", closed: false, reason: "" };

export function CalendarClient({ basePath }: { basePath: string }) {
  const [date, setDate] = useState(todayInMoscow());
  const [blockOpen, setBlockOpen] = useState(false);
  const [block, setBlock] = useState(initialBlockForm);
  const [formError, setFormError] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);

  const appointmentsPath = `/api/admin/appointments?date_from=${date}&date_to=${date}`;
  const exceptionsPath = `/api/admin/schedule/exceptions?date_from=${date}&date_to=${date}`;

  const appointments = useAdminData<AdminAppointment[]>(appointmentsPath);
  const template = useAdminData<ScheduleTemplate[]>("/api/admin/schedule/template");
  const exceptions = useAdminData<ScheduleException[]>(exceptionsPath);

  const weekday = apiWeekday(date);
  const templateRows = template.data;
  const appointmentRows = appointments.data;
  const exceptionRows = exceptions.data;
  const row = templateRows?.find((item) => item.weekday === weekday && item.is_active) ?? null;

  const dayAvailability = resolveCalendarDay({
    weekday,
    template: { data: templateRows, loading: template.loading, error: template.error },
    appointments: {
      data: appointmentRows,
      loading: appointments.loading,
      error: appointments.error,
    },
    exceptions: {
      data: exceptionRows,
      loading: exceptions.loading,
      error: exceptions.error,
    },
  });

  const retryDayData = () => {
    if (dayAvailability.status !== "error") {
      return;
    }
    if (dayAvailability.retry === "template") {
      template.reload();
    } else if (dayAvailability.retry === "appointments") {
      appointments.reload();
    } else {
      exceptions.reload();
    }
  };

  async function blockTime(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError("");
    setNotice("");

    if (!block.closed && (!block.start || !block.end || block.end <= block.start)) {
      setFormError("Укажите корректный интервал: конец позже начала.");
      return;
    }

    setSaving(true);
    try {
      await adminRequest<ScheduleException>("/api/admin/schedule/exceptions", {
        method: "POST",
        body: JSON.stringify({
          date,
          start_time: block.closed ? null : toApiTime(block.start),
          end_time: block.closed ? null : toApiTime(block.end),
          is_closed: block.closed,
          reason: block.reason.trim() || null,
        }),
      });
      setNotice(block.closed ? "День закрыт." : "Время заблокировано.");
      setBlock(initialBlockForm);
      setBlockOpen(false);
      exceptions.reload();
    } catch (caught) {
      setFormError(
        caught instanceof AdminApiError ? caught.message : "Не удалось заблокировать время.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function removeException(id: number) {
    setFormError("");
    setNotice("");
    try {
      await adminRequest<null>(`/api/admin/schedule/exceptions/${id}`, { method: "DELETE" });
      setNotice("Исключение удалено.");
      exceptions.reload();
    } catch (caught) {
      setFormError(
        caught instanceof AdminApiError ? caught.message : "Не удалось удалить исключение.",
      );
    }
  }

  return (
    <>
      <AdminPageHeader
        title="Календарь"
        description="Записи, свободные окна и блокировки на выбранный день. Время — Europe/Moscow."
        actions={
          <Link href={`${basePath}/appointments?date=${date}`} className="admin-btn admin-btn--primary">
            Добавить запись
          </Link>
        }
      />

      <AdminCard className="mb-4">
        <div className="admin-inline">
          <div className="admin-field">
            <label className="admin-label" htmlFor="calendar-date">
              Дата
            </label>
            <input
              id="calendar-date"
              type="date"
              className="admin-input"
              value={date}
              onChange={(event) => {
                setNotice("");
                setFormError("");
                setDate(event.target.value || todayInMoscow());
              }}
            />
          </div>
          <button
            type="button"
            className="admin-btn admin-btn--secondary"
            onClick={() => setDate((value) => addDays(value, -1))}
          >
            ← Предыдущий
          </button>
          <button
            type="button"
            className="admin-btn admin-btn--secondary"
            onClick={() => setDate(todayInMoscow())}
          >
            Сегодня
          </button>
          <button
            type="button"
            className="admin-btn admin-btn--secondary"
            onClick={() => setDate((value) => addDays(value, 1))}
          >
            Следующий →
          </button>
          <button
            type="button"
            className="admin-btn admin-btn--primary"
            onClick={() => {
              setBlockOpen((value) => !value);
              setFormError("");
              setNotice("");
            }}
            aria-expanded={blockOpen}
          >
            Заблокировать время
          </button>
        </div>
        {template.error ? (
          <div className="mt-3">
            <ErrorBlock message={template.error} onRetry={template.reload} />
          </div>
        ) : template.loading || templateRows === null ? (
          <div className="mt-3">
            <LoadingBlock label="Загружаем расписание…" />
          </div>
        ) : (
          <p className="admin-help mt-3">
            {weekdayLabels[weekday]}, {formatPlainDate(date)} ·{" "}
            {row
              ? `график ${hhmm(row.start_time)}–${hhmm(row.end_time)}`
              : "нет рабочего шаблона на этот день"}
            {row?.lunch_start && row?.lunch_end
              ? ` · обед ${hhmm(row.lunch_start)}–${hhmm(row.lunch_end)}`
              : ""}
          </p>
        )}
      </AdminCard>

      {notice ? <p className="admin-success mb-4">{notice}</p> : null}
      {formError ? <p className="admin-error mb-4">{formError}</p> : null}

      {blockOpen ? (
        <AdminCard className="mb-4">
          <h2 className="admin-card__title mb-3">Блокировка времени</h2>
          <form onSubmit={blockTime}>
            <div className="admin-inline">
              <div className="admin-field">
                <label className="admin-label" htmlFor="block-start">
                  Начало
                </label>
                <TimeInput
                  id="block-start"
                  className="admin-input"
                  value={block.start}
                  disabled={block.closed}
                  onChange={(value) => setBlock((previous) => ({ ...previous, start: value }))}
                />
              </div>
              <div className="admin-field">
                <label className="admin-label" htmlFor="block-end">
                  Конец
                </label>
                <TimeInput
                  id="block-end"
                  className="admin-input"
                  value={block.end}
                  disabled={block.closed}
                  onChange={(value) => setBlock((previous) => ({ ...previous, end: value }))}
                />
              </div>
              <div className="admin-field">
                <label className="admin-label" htmlFor="block-reason">
                  Причина
                </label>
                <input
                  id="block-reason"
                  type="text"
                  className="admin-input"
                  maxLength={300}
                  placeholder="Например, обучение"
                  value={block.reason}
                  onChange={(event) => setBlock((value) => ({ ...value, reason: event.target.value }))}
                />
              </div>
              <label className="admin-checkbox mb-2">
                <input
                  type="checkbox"
                  checked={block.closed}
                  onChange={(event) => setBlock((value) => ({ ...value, closed: event.target.checked }))}
                />
                Закрыть весь день
              </label>
              <button type="submit" className="admin-btn admin-btn--primary" disabled={saving}>
                {saving ? "Сохраняем…" : "Заблокировать"}
              </button>
            </div>
          </form>
        </AdminCard>
      ) : null}

      <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
        <AdminCard className="min-w-0">
          <div className="admin-card__head">
            <h2 className="admin-card__title">Записи на день</h2>
          </div>

          {appointments.error ? (
            <ErrorBlock message={appointments.error} onRetry={appointments.reload} />
          ) : appointments.loading || appointmentRows === null ? (
            <LoadingBlock label="Загружаем записи…" />
          ) : appointmentRows.length === 0 ? (
            <EmptyBlock>На этот день записей нет.</EmptyBlock>
          ) : (
            <div className="admin-timeline">
              {appointmentRows.map((appointment) => (
                <div
                  key={appointment.id}
                  className={`admin-appointment${
                    appointment.status === "cancelled" ? " admin-appointment--cancelled" : ""
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <strong className="text-sm">
                      {formatTime(appointment.start_at)}–{formatTime(appointment.end_at)}
                    </strong>
                    <StatusBadge status={appointment.status} />
                  </div>
                  <div className="mt-1 text-sm font-semibold text-ink">{appointment.patient_name}</div>
                  <div className="mt-1 text-xs text-muted">
                    {appointment.service_name} · {formatPrice(appointment.price)} ·{" "}
                    {appointment.duration_min} мин
                  </div>
                  <div className="mt-1 text-xs text-muted">{appointment.patient_phone}</div>
                </div>
              ))}
            </div>
          )}
        </AdminCard>

        <div className="grid min-w-0 content-start gap-4">
          <AdminCard className="min-w-0">
            <div className="admin-card__head">
              <h2 className="admin-card__title">Свободные окна</h2>
            </div>
            {dayAvailability.status === "loading" ? (
              <LoadingBlock label="Считаем свободные окна…" />
            ) : dayAvailability.status === "error" ? (
              <ErrorBlock
                message={dayAvailability.error}
                onRetry={retryDayData}
              />
            ) : dayAvailability.state.closed ? (
              <EmptyBlock>В этот день приёма нет.</EmptyBlock>
            ) : dayAvailability.state.free.length === 0 ? (
              <EmptyBlock>Свободного времени не осталось.</EmptyBlock>
            ) : (
              <div className="admin-timeline">
                {dayAvailability.state.free.map((window) => (
                  <div
                    className="admin-free-window"
                    key={`${window.start}-${window.end}`}
                    data-testid="free-slot"
                  >
                    Свободно {minutesToHhmm(window.start)}–{minutesToHhmm(window.end)}
                  </div>
                ))}
              </div>
            )}
          </AdminCard>

          <AdminCard className="min-w-0">
            <div className="admin-card__head">
              <h2 className="admin-card__title">Исключения дня</h2>
            </div>
            {exceptions.error ? (
              <ErrorBlock message={exceptions.error} onRetry={exceptions.reload} />
            ) : exceptions.loading || exceptionRows === null ? (
              <LoadingBlock label="Загружаем исключения…" />
            ) : exceptionRows.length === 0 ? (
              <EmptyBlock>Исключений нет.</EmptyBlock>
            ) : (
              <div className="admin-list">
                {exceptionRows.map((exception) => (
                  <div className="admin-list__item" key={exception.id}>
                    <span className="text-sm">
                      {exception.is_closed
                        ? "Весь день закрыт"
                        : `${hhmm(exception.start_time)}–${hhmm(exception.end_time)}`}
                      {exception.reason ? ` · ${exception.reason}` : ""}
                    </span>
                    <button
                      type="button"
                      className="admin-btn admin-btn--danger admin-btn--small"
                      onClick={() => removeException(exception.id)}
                    >
                      Удалить
                    </button>
                  </div>
                ))}
              </div>
            )}
          </AdminCard>
        </div>
      </div>
    </>
  );
}
