import type {
  AdminAppointment,
  ScheduleException,
  ScheduleTemplate,
} from "@/lib/admin-types";
import { minutesToHhmm, moscowMinutes } from "@/lib/admin-format";

export type MinuteWindow = { start: number; end: number };

export type CalendarResource<T> = {
  data: T | null;
  loading: boolean;
  error: string | null;
};

export type CalendarDaySource = "template" | "appointments" | "exceptions";

export type DayScheduleState = {
  closed: boolean;
  open: number;
  close: number;
  title: string;
  free: MinuteWindow[];
};

export type CalendarDayAvailability =
  | { status: "loading" }
  | { status: "error"; error: string; retry: CalendarDaySource }
  | { status: "ready"; state: DayScheduleState };

export function hmToMinutes(value: string): number {
  const [hours, minutes] = value.split(":").map(Number);
  return hours * 60 + minutes;
}

export function subtractWindow(windows: MinuteWindow[], cut: MinuteWindow): MinuteWindow[] {
  if (
    !Number.isFinite(cut.start) ||
    !Number.isFinite(cut.end) ||
    cut.end <= cut.start
  ) {
    return windows;
  }
  const result: MinuteWindow[] = [];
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

export function computeDayState(
  row: ScheduleTemplate | null,
  exceptions: ScheduleException[],
  appointments: AdminAppointment[],
): DayScheduleState {
  if (!row) {
    return { closed: true, open: 0, close: 0, title: "Приёма нет", free: [] };
  }

  const open = hmToMinutes(row.start_time);
  const close = hmToMinutes(row.end_time);
  const closedException = exceptions.some((item) => item.is_closed);

  let windows: MinuteWindow[] = closedException ? [] : [{ start: open, end: close }];

  const cuts: MinuteWindow[] = [];
  const addCut = (start: number, end: number) => {
    if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
      cuts.push({ start, end });
    }
  };
  if (row.lunch_start && row.lunch_end) {
    addCut(hmToMinutes(row.lunch_start), hmToMinutes(row.lunch_end));
  }
  for (const exception of exceptions) {
    if (!exception.is_closed && exception.start_time && exception.end_time) {
      addCut(hmToMinutes(exception.start_time), hmToMinutes(exception.end_time));
    }
  }
  for (const appointment of appointments) {
    if (appointment.status === "cancelled") continue;
    addCut(moscowMinutes(appointment.start_at), moscowMinutes(appointment.end_at));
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
}

export function resolveCalendarDay({
  weekday,
  template,
  appointments,
  exceptions,
}: {
  weekday: number;
  template: CalendarResource<ScheduleTemplate[]>;
  appointments: CalendarResource<AdminAppointment[]>;
  exceptions: CalendarResource<ScheduleException[]>;
}): CalendarDayAvailability {
  if (template.error) {
    return { status: "error", error: template.error, retry: "template" };
  }
  if (appointments.error) {
    return { status: "error", error: appointments.error, retry: "appointments" };
  }
  if (exceptions.error) {
    return { status: "error", error: exceptions.error, retry: "exceptions" };
  }
  if (
    template.loading ||
    appointments.loading ||
    exceptions.loading ||
    template.data === null ||
    appointments.data === null ||
    exceptions.data === null
  ) {
    return { status: "loading" };
  }

  const row =
    template.data.find((item) => item.weekday === weekday && item.is_active) ?? null;
  return {
    status: "ready",
    state: computeDayState(row, exceptions.data, appointments.data),
  };
}
