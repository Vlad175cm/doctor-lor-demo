import { describe, expect, it } from "vitest";
import {
  computeDayState,
  resolveCalendarDay,
  subtractWindow,
  type CalendarResource,
  type MinuteWindow,
} from "./admin-calendar";
import type {
  AdminAppointment,
  ScheduleException,
  ScheduleTemplate,
} from "./admin-types";

const ROW: ScheduleTemplate = {
  id: 1,
  weekday: 0,
  start_time: "10:00:00",
  end_time: "19:00:00",
  lunch_start: "13:00:00",
  lunch_end: "13:15:00",
  is_active: true,
};

function appointment(overrides: Partial<AdminAppointment> = {}): AdminAppointment {
  return {
    id: 1,
    public_id: "11111111-1111-4111-8111-111111111111",
    service_id: 1,
    service_name: "Первичная консультация",
    patient_name: "Иванов Иван Иванович",
    patient_phone: "+79000000000",
    patient_email: null,
    patient_type: "adult",
    patient_birth_date: null,
    guardian_name: null,
    is_first_visit: true,
    status: "confirmed",
    source: "public",
    start_at: "2026-12-16T10:00:00+03:00",
    end_at: "2026-12-16T10:30:00+03:00",
    price: 1500,
    duration_min: 30,
    created_at: "2026-12-16T09:00:00+03:00",
    updated_at: "2026-12-16T09:00:00+03:00",
    ...overrides,
  };
}

function exception(overrides: Partial<ScheduleException> = {}): ScheduleException {
  return {
    id: 1,
    date: "2026-12-16",
    start_time: "12:00:00",
    end_time: "15:00:00",
    is_closed: false,
    reason: null,
    ...overrides,
  };
}

const ready = <T,>(data: T): CalendarResource<T> => ({
  data,
  loading: false,
  error: null,
});

describe("subtractWindow", () => {
  const window: MinuteWindow[] = [{ start: 600, end: 1140 }];

  it.each([
    ["zero-length", { start: 700, end: 700 }],
    ["reversed", { start: 720, end: 700 }],
    ["NaN start", { start: Number.NaN, end: 720 }],
    ["NaN end", { start: 600, end: Number.NaN }],
    ["infinite", { start: 600, end: Number.POSITIVE_INFINITY }],
  ])("returns windows unchanged for an invalid %s cut", (_name, cut) => {
    expect(subtractWindow(window, cut)).toEqual(window);
    expect(subtractWindow(window, cut)).toBe(window);
  });

  it("splits a window around a blocking interval", () => {
    expect(subtractWindow(window, { start: 720, end: 900 })).toEqual([
      { start: 600, end: 720 },
      { start: 900, end: 1140 },
    ]);
  });

  it("ignores cuts outside or touching window boundaries", () => {
    expect(subtractWindow(window, { start: 540, end: 600 })).toEqual(window);
    expect(subtractWindow(window, { start: 1140, end: 1200 })).toEqual(window);
  });

  it("removes an interval that covers the whole window", () => {
    expect(subtractWindow(window, { start: 500, end: 1200 })).toEqual([]);
  });

  it("drops resulting gaps shorter than 10 minutes", () => {
    expect(
      subtractWindow([{ start: 600, end: 610 }], { start: 605, end: 610 }),
    ).toEqual([]);
    expect(
      subtractWindow([{ start: 600, end: 610 }], { start: 600, end: 600 }),
    ).toEqual([{ start: 600, end: 610 }]);
  });
});

describe("computeDayState", () => {
  it("subtracts lunch and a blocking exception interval from template hours", () => {
    const state = computeDayState(ROW, [exception()], []);

    expect(state).toEqual({
      closed: false,
      open: 600,
      close: 1140,
      title: "10:00–19:00",
      free: [
        { start: 600, end: 720 },
        { start: 900, end: 1140 },
      ],
    });
  });

  it("subtracts active appointments and ignores cancelled ones", () => {
    const withBooking = computeDayState(ROW, [], [appointment()]);
    expect(withBooking.free).toEqual([
      { start: 630, end: 780 },
      { start: 795, end: 1140 },
    ]);

    const withCancelled = computeDayState(ROW, [], [
      appointment({ status: "cancelled" }),
    ]);
    expect(withCancelled.free).toEqual([
      { start: 600, end: 780 },
      { start: 795, end: 1140 },
    ]);
  });

  it("marks a closed exception day as closed with no free windows", () => {
    const state = computeDayState(
      ROW,
      [exception({ is_closed: true, start_time: null, end_time: null })],
      [],
    );

    expect(state.closed).toBe(true);
    expect(state.free).toEqual([]);
  });

  it("has no lunch cut when one or both lunch fields are missing", () => {
    const noEnd = computeDayState({ ...ROW, lunch_end: null }, [], []);
    expect(noEnd.free).toEqual([{ start: 600, end: 1140 }]);

    const noStart = computeDayState({ ...ROW, lunch_start: null }, [], []);
    expect(noStart.free).toEqual([{ start: 600, end: 1140 }]);
  });

  it("ignores incomplete or reversed exception intervals", () => {
    const state = computeDayState(
      ROW,
      [
        exception({ id: 1, start_time: "12:00:00", end_time: null }),
        exception({ id: 2, start_time: null, end_time: "15:00:00" }),
        exception({ id: 3, start_time: "15:00:00", end_time: "14:00:00" }),
      ],
      [],
    );

    expect(state.free).toEqual([
      { start: 600, end: 780 },
      { start: 795, end: 1140 },
    ]);
  });

  it("returns an empty schedule when there is no template row", () => {
    expect(computeDayState(null, [], [])).toEqual({
      closed: true,
      open: 0,
      close: 0,
      title: "Приёма нет",
      free: [],
    });
  });
});

describe("resolveCalendarDay", () => {
  const templateReady = ready([ROW]);
  const appointmentsReady = ready<AdminAppointment[]>([]);
  const exceptionsReady = ready<ScheduleException[]>([]);

  it("waits for template, appointments and exceptions before computing windows", () => {
    expect(
      resolveCalendarDay({
        weekday: 0,
        template: { data: null, loading: true, error: null },
        appointments: appointmentsReady,
        exceptions: exceptionsReady,
      }),
    ).toEqual({ status: "loading" });

    expect(
      resolveCalendarDay({
        weekday: 0,
        template: templateReady,
        appointments: { data: null, loading: true, error: null },
        exceptions: exceptionsReady,
      }),
    ).toEqual({ status: "loading" });

    expect(
      resolveCalendarDay({
        weekday: 0,
        template: templateReady,
        appointments: appointmentsReady,
        exceptions: { data: null, loading: true, error: null },
      }),
    ).toEqual({ status: "loading" });

    // Retained data during reload is still treated as loading.
    expect(
      resolveCalendarDay({
        weekday: 0,
        template: templateReady,
        appointments: { data: [], loading: true, error: null },
        exceptions: exceptionsReady,
      }),
    ).toEqual({ status: "loading" });
  });

  it("surfaces resource errors with the source to retry, even if old data exists", () => {
    expect(
      resolveCalendarDay({
        weekday: 0,
        template: { data: [ROW], loading: false, error: "template failed" },
        appointments: appointmentsReady,
        exceptions: exceptionsReady,
      }),
    ).toEqual({ status: "error", error: "template failed", retry: "template" });

    expect(
      resolveCalendarDay({
        weekday: 0,
        template: templateReady,
        appointments: { data: [], loading: false, error: "appointments failed" },
        exceptions: exceptionsReady,
      }),
    ).toEqual({
      status: "error",
      error: "appointments failed",
      retry: "appointments",
    });

    expect(
      resolveCalendarDay({
        weekday: 0,
        template: templateReady,
        appointments: appointmentsReady,
        exceptions: { data: [], loading: false, error: "exceptions failed" },
      }),
    ).toEqual({
      status: "error",
      error: "exceptions failed",
      retry: "exceptions",
    });
  });

  it("computes the ready day state for the matching active weekday", () => {
    const result = resolveCalendarDay({
      weekday: 0,
      template: templateReady,
      appointments: ready([appointment()]),
      exceptions: ready([exception()]),
    });

    expect(result).toEqual({
      status: "ready",
      state: {
        closed: false,
        open: 600,
        close: 1140,
        title: "10:00–19:00",
        free: [
          { start: 630, end: 720 },
          { start: 900, end: 1140 },
        ],
      },
    });
  });

  it("treats a missing or inactive weekday template as closed", () => {
    expect(
      resolveCalendarDay({
        weekday: 1,
        template: templateReady,
        appointments: appointmentsReady,
        exceptions: exceptionsReady,
      }),
    ).toEqual({
      status: "ready",
      state: {
        closed: true,
        open: 0,
        close: 0,
        title: "Приёма нет",
        free: [],
      },
    });

    expect(
      resolveCalendarDay({
        weekday: 0,
        template: ready([{ ...ROW, is_active: false }]),
        appointments: appointmentsReady,
        exceptions: exceptionsReady,
      }),
    ).toMatchObject({ status: "ready", state: { closed: true, free: [] } });
  });
});
