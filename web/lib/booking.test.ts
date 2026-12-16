import { describe, expect, it } from "vitest";
import {
  buildDays,
  dateInTimezone,
  formatSlotTime,
  isAtLeastOneMonthOld,
  isTelegramDeepLink,
  normalizePhone,
  parseSlotsPayload,
  serviceSlugFor,
  shiftMonth,
  slotReasonLabel,
} from "./booking";

describe("normalizePhone", () => {
  it.each([
    ["+7 (900) 000-00-00", "+79000000000"],
    ["8 900 000 00 00", "+79000000000"],
    ["9000000000", "+79000000000"],
    ["7-900-000-00-00", "+79000000000"],
  ])("normalizes %s", (input, expected) => {
    expect(normalizePhone(input)).toBe(expected);
  });

  it.each([
    "",
    "123",
    "+7 900 000-00-0",
    "+7 900 000-00-001",
    "abc",
    "7123456789",
    "8123456789",
  ])("rejects %s", (input) => {
    expect(normalizePhone(input)).toBeNull();
  });

  it("rejects ten-digit numbers that start with a truncated country code", () => {
    expect(normalizePhone("7900000000")).toBeNull();
    expect(normalizePhone("8900000000")).toBeNull();
  });
});

describe("isAtLeastOneMonthOld", () => {
  it("accepts exactly one calendar month", () => {
    expect(isAtLeastOneMonthOld("2026-11-15", "2026-12-15")).toBe(true);
  });

  it("rejects one day short of a month", () => {
    expect(isAtLeastOneMonthOld("2026-11-16", "2026-12-15")).toBe(false);
  });

  it("rejects a birth date in the future", () => {
    expect(isAtLeastOneMonthOld("2026-12-16", "2026-12-15")).toBe(false);
  });

  it("clamps the month before the appointment backwards like the API", () => {
    expect(isAtLeastOneMonthOld("2026-01-31", "2026-02-28")).toBe(false);
    expect(isAtLeastOneMonthOld("2026-01-28", "2026-02-28")).toBe(true);
    expect(isAtLeastOneMonthOld("2024-01-31", "2024-02-29")).toBe(false);
    expect(isAtLeastOneMonthOld("2024-01-29", "2024-02-29")).toBe(true);
    expect(isAtLeastOneMonthOld("2026-01-31", "2026-03-31")).toBe(true);
  });

  it("uses the appointment date so a child can age into the rule", () => {
    expect(isAtLeastOneMonthOld("2026-12-20", "2026-12-15")).toBe(false);
    expect(isAtLeastOneMonthOld("2026-12-20", "2027-01-20")).toBe(true);
    expect(isAtLeastOneMonthOld("2026-12-21", "2027-01-20")).toBe(false);
  });

  it("rejects an empty date", () => {
    expect(isAtLeastOneMonthOld("", "2026-12-15")).toBe(false);
  });
});

describe("buildDays", () => {
  it("starts today and never includes Sunday", () => {
    const days = buildDays("2026-12-14");

    expect(days[0]?.iso).toBe("2026-12-14");
    expect(days.some((day) => day.weekday === 0)).toBe(false);
    expect(days).toHaveLength(26);
  });

  it("skips a Sunday start", () => {
    const days = buildDays("2026-12-20");

    expect(days[0]?.iso).toBe("2026-12-21");
    expect(days.some((day) => day.weekday === 0)).toBe(false);
  });

  it("returns strictly increasing unique dates", () => {
    const days = buildDays("2026-12-31");
    const isos = days.map((day) => day.iso);

    expect(new Set(isos).size).toBe(isos.length);
    expect([...isos].sort()).toEqual(isos);
  });
});

describe("shiftMonth", () => {
  it("clamps to the last day of the target month", () => {
    expect(shiftMonth("2026-01-31", 1)).toBe("2026-02-28");
    expect(shiftMonth("2024-01-31", 1)).toBe("2024-02-29");
    expect(shiftMonth("2026-03-31", -1)).toBe("2026-02-28");
  });
});

describe("dateInTimezone", () => {
  it("uses the Moscow calendar day", () => {
    expect(dateInTimezone(new Date("2026-12-14T22:30:00Z"))).toBe("2026-12-15");
    expect(dateInTimezone(new Date("2026-12-14T20:59:00Z"))).toBe("2026-12-14");
  });
});

describe("serviceSlugFor", () => {
  it("maps the booking matrix to API slugs", () => {
    expect(serviceSlugFor("adult", "first")).toBe("consultation-adult-primary");
    expect(serviceSlugFor("child", "first")).toBe("consultation-child-primary");
    expect(serviceSlugFor("adult", "repeat")).toBe("consultation-repeat");
    expect(serviceSlugFor("child", "repeat")).toBe("consultation-repeat");
  });
});

describe("parseSlotsPayload", () => {
  it("parses all_slots and day_closed", () => {
    const start = "2026-12-16T10:00:00+03:00";
    expect(
      parseSlotsPayload({
        slots: [start],
        all_slots: [
          { start_at: start, available: true, reason: null },
          {
            start_at: "2026-12-16T10:10:00+03:00",
            available: false,
            reason: "booked",
          },
        ],
        day_closed: false,
      }),
    ).toEqual({
      allSlots: [
        { start_at: start, available: true, reason: null },
        {
          start_at: "2026-12-16T10:10:00+03:00",
          available: false,
          reason: "booked",
        },
      ],
      dayClosed: false,
    });
  });

  it("falls back to legacy slots as available", () => {
    const start = "2026-12-16T10:00:00+03:00";
    expect(parseSlotsPayload({ slots: [start] })).toEqual({
      allSlots: [{ start_at: start, available: true, reason: null }],
      dayClosed: false,
    });
  });

  it("handles malformed payloads and closed days", () => {
    expect(parseSlotsPayload(null)).toEqual({ allSlots: [], dayClosed: false });
    expect(parseSlotsPayload({ slots: "nope" })).toEqual({
      allSlots: [],
      dayClosed: false,
    });
    expect(parseSlotsPayload({ slots: ["x"], all_slots: [], day_closed: true })).toEqual({
      allSlots: [],
      dayClosed: true,
    });
  });

  it("normalizes reason for available and invalid unavailable entries", () => {
    expect(
      parseSlotsPayload({
        all_slots: [
          { start_at: "a", available: true, reason: "booked" },
          { start_at: "b", available: false },
          { start_at: 3, available: false, reason: "past" },
          null,
        ],
      }),
    ).toEqual({
      allSlots: [
        { start_at: "a", available: true, reason: null },
        { start_at: "b", available: false, reason: null },
      ],
      dayClosed: false,
    });
  });
});

describe("slotReasonLabel", () => {
  it.each([
    ["booked", "Занято"],
    ["lunch", "Обед"],
    ["past", "Время прошло"],
    ["cutoff", "Нельзя записаться менее чем за 2 часа"],
    ["horizon", "Далеко от текущей даты"],
    ["exception", "Недоступно"],
    ["unknown", "Недоступно"],
    [null, "Недоступно"],
  ])("labels %s", (reason, expected) => {
    expect(slotReasonLabel(reason)).toBe(expected);
  });
});

describe("formatSlotTime", () => {
  it("formats Moscow time", () => {
    expect(formatSlotTime("2026-12-16T13:00:00+03:00")).toBe("13:00");
    expect(formatSlotTime("2026-12-16T10:00:00Z")).toBe("13:00");
  });
});

describe("isTelegramDeepLink", () => {
  it("accepts only https t.me links", () => {
    expect(isTelegramDeepLink("https://t.me/doctorlorPZ_bot?start=abc123")).toBe(true);
    expect(isTelegramDeepLink("http://t.me/doctorlorPZ_bot?start=abc123")).toBe(false);
    expect(isTelegramDeepLink("https://example.test/?start=abc")).toBe(false);
    expect(isTelegramDeepLink("javascript:alert(1)")).toBe(false);
    expect(isTelegramDeepLink(null)).toBe(false);
  });
});
