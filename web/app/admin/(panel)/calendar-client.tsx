"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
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
import type { AdminAppointment, ScheduleException, ScheduleTemplate } from "@/lib/admin-types";
import {
  addDays,
  apiWeekday,
  formatPrice,
  formatPlainDate,
  formatTime,
  hhmm,
  minutesToHhmm,
  moscowMinutes,
  toApiTime,
  todayInMoscow,
  weekdayLabels,
} from "@/lib/admin-format";

type Window = { start: number; end: number };

function hmToMinutes(value: string): number {
  const [hours, minutes] = value.split(":").map(Number);
  return hours * 60 + minutes;
}

function subtractWindow(windows: Window[], cut: Window): Window[] {
  const result: Window[] = [];
  for (const window of windows) {
    if (cut.end <= window.start || cut.start >= window.end) {
      result.push(window);
      continue;
    }
    if (cut.start > window.start) {
      result.push({ start: window.start, end: cut.start });
    }
    if (cut.end < window.end) {
      result.push({ start: cut.end, end: window.end });
    }
  }
  return result.filter((window) => window.end - window.start >= 10);
}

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
  const row = template.data?.find((item) => item.weekday === weekday && item.is_active) ?? null;

  const dayState = useMemo(() => {
    const dayExceptions = exceptions.data ?? [];
    if (!row) {
      return { closed: true, open: 0, close: 0, title: "Приёма нет", free: [] as Window[] };
    }

    const open = hmToMinutes(row.start_time);
    const close = hmToMinutes(row.end_time);
    const closedException = dayExceptions.some((item) => item.is_closed);

    let windows: Window[] = closedException ? [] : [{ start: open, end: close }];

    const cuts: Window[] = [];
    if (row.lunch_start && row.lunch_end) {
      cuts.push({ start: hmToMinutes(row.lunch_start), end: hmToMinutes(row.lunch_end) });
    }
    for (const exception of dayExceptions) {
      if (!exception.is_closed && exception.start_time && exception.end_time) {
        cuts.push({
          start: hmToMinutes(exception.start_time),
          end: hmToMinutes(exception.end_time),
        });
      }
    }
    for (const appointment of appointments.data ?? []) {
      if (appointment.status === "cancelled") continue;
      cuts.push({
        start: moscowMinutes(appointment.start_at),
        end: moscowMinutes(appointment.end_at),
      });
    }

    for (const cut of cuts) {
      windows = subtractWindow(windows, cut);
    }

    return {
      closed: closedException,
      open,
      close,
      title: `${minutesToHhmm(open)}–${minutesToHhmm(close)}`,
      free: windows,
    };
  }, [row, exceptions.data, appointments.data]);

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
        <p className="admin-help mt-3">
          {weekdayLabels[weekday]}, {formatPlainDate(date)} ·{" "}
          {row ? `график ${dayState.title}` : "нет рабочего шаблона на этот день"}
          {row?.lunch_start && row?.lunch_end
            ? ` · обед ${hhmm(row.lunch_start)}–${hhmm(row.lunch_end)}`
            : ""}
        </p>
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

      <div className="grid gap-4 xl:grid-cols-[1.15fr_.85fr]">
        <AdminCard>
          <div className="admin-card__head">
            <h2 className="admin-card__title">Записи на день</h2>
          </div>

          {appointments.error ? (
            <ErrorBlock message={appointments.error} onRetry={appointments.reload} />
          ) : appointments.loading && !appointments.data ? (
            <LoadingBlock label="Загружаем записи…" />
          ) : (appointments.data ?? []).length === 0 ? (
            <EmptyBlock>На этот день записей нет.</EmptyBlock>
          ) : (
            <div className="admin-timeline">
              {(appointments.data ?? []).map((appointment) => (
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

        <div className="grid content-start gap-4">
          <AdminCard>
            <div className="admin-card__head">
              <h2 className="admin-card__title">Свободные окна</h2>
            </div>
            {dayState.closed ? (
              <EmptyBlock>В этот день приёма нет.</EmptyBlock>
            ) : dayState.free.length === 0 ? (
              <EmptyBlock>Свободного времени не осталось.</EmptyBlock>
            ) : (
              <div className="admin-timeline">
                {dayState.free.map((window) => (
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

          <AdminCard>
            <div className="admin-card__head">
              <h2 className="admin-card__title">Исключения дня</h2>
            </div>
            {exceptions.error ? (
              <ErrorBlock message={exceptions.error} onRetry={exceptions.reload} />
            ) : (exceptions.data ?? []).length === 0 ? (
              <EmptyBlock>Исключений нет.</EmptyBlock>
            ) : (
              <div className="admin-list">
                {(exceptions.data ?? []).map((exception) => (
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
