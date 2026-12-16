import type { SlotOption } from "@/lib/types";

export const MOSCOW_TIME_ZONE = "Europe/Moscow";

export const SERVICE_SLUG_ADULT = "consultation-adult-primary";
export const SERVICE_SLUG_CHILD = "consultation-child-primary";
export const SERVICE_SLUG_REPEAT = "consultation-repeat";

const WEEKDAYS_SHORT = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];
const WEEKDAYS_FULL = [
  "воскресенье",
  "понедельник",
  "вторник",
  "среда",
  "четверг",
  "пятница",
  "суббота",
];
const MONTHS_SHORT = [
  "янв",
  "фев",
  "мар",
  "апр",
  "май",
  "июн",
  "июл",
  "авг",
  "сен",
  "окт",
  "ноя",
  "дек",
];
export const MONTHS_GENITIVE = [
  "января",
  "февраля",
  "марта",
  "апреля",
  "мая",
  "июня",
  "июля",
  "августа",
  "сентября",
  "октября",
  "ноября",
  "декабря",
];

const slotTimeFormatter = new Intl.DateTimeFormat("ru-RU", {
  timeZone: MOSCOW_TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

const appointmentDateFormatter = new Intl.DateTimeFormat("ru-RU", {
  timeZone: MOSCOW_TIME_ZONE,
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
});

export type PatientType = "adult" | "child";
export type VisitType = "first" | "repeat";

export type DayOption = {
  iso: string;
  weekday: number;
  weekdayShort: string;
  day: number;
  monthShort: string;
  monthGenitive: string;
  ariaLabel: string;
};

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/** Calendar date (YYYY-MM-DD) in the clinic time zone. */
export function dateInTimezone(date: Date, timeZone: string = MOSCOW_TIME_ZONE): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function isoFromUtcDate(date: Date): string {
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
}

/** Today plus the next 29 days, Sundays excluded. */
export function buildDays(todayIso: string, windowDays = 30): DayOption[] {
  const [year, month, day] = todayIso.split("-").map(Number);
  const result: DayOption[] = [];

  for (let offset = 0; offset < windowDays; offset += 1) {
    const date = new Date(Date.UTC(year, month - 1, day + offset, 12));
    const weekday = date.getUTCDay();
    if (weekday === 0) {
      continue;
    }
    const dayNumber = date.getUTCDate();
    const monthIndex = date.getUTCMonth();
    result.push({
      iso: isoFromUtcDate(date),
      weekday,
      weekdayShort: WEEKDAYS_SHORT[weekday],
      day: dayNumber,
      monthShort: MONTHS_SHORT[monthIndex],
      monthGenitive: MONTHS_GENITIVE[monthIndex],
      ariaLabel: `${dayNumber} ${MONTHS_GENITIVE[monthIndex]} ${date.getUTCFullYear()}, ${WEEKDAYS_FULL[weekday]}`,
    });
  }

  return result;
}

/** Calendar-month boundary with end-of-month clamping (31 Mar → 28/29 Feb). */
export function shiftMonth(iso: string, delta: number): string {
  const [year, month, day] = iso.split("-").map(Number);
  const target = new Date(Date.UTC(year, month - 1 + delta, 1, 12));
  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0, 12),
  ).getUTCDate();
  return `${target.getUTCFullYear()}-${pad2(target.getUTCMonth() + 1)}-${pad2(
    Math.min(day, lastDay),
  )}`;
}

/**
 * A child is bookable online from one full calendar month of age at the
 * appointment date. Mirrors the API's `_one_month_before` rule: the reference
 * month is clamped backwards (appointment 28 Feb → 28 Jan), so a child born
 * 31 Jan is not yet one month old on 28 Feb.
 */
export function isAtLeastOneMonthOld(birthDate: string, appointmentDateIso: string): boolean {
  if (!birthDate) {
    return false;
  }
  return birthDate <= shiftMonth(appointmentDateIso, -1);
}

/** Accepts 8XXXXXXXXXX, 7XXXXXXXXXX, 10 digits or +7XXXXXXXXXX. */
export function normalizePhone(raw: string): string | null {
  const digits = raw.replace(/\D/g, "");
  let normalized = digits;
  if (normalized.length === 10) {
    // A 10-digit number starting with 7/8 is a truncated country code, not a
    // subscriber number; prepending 7 would silently dial the wrong person.
    if (normalized.startsWith("7") || normalized.startsWith("8")) {
      return null;
    }
    normalized = `7${normalized}`;
  } else if (normalized.length === 11 && normalized.startsWith("8")) {
    normalized = `7${normalized.slice(1)}`;
  }
  return /^7\d{10}$/.test(normalized) ? `+${normalized}` : null;
}

export function serviceSlugFor(patientType: PatientType, visitType: VisitType): string {
  if (visitType === "repeat") {
    return SERVICE_SLUG_REPEAT;
  }
  return patientType === "child" ? SERVICE_SLUG_CHILD : SERVICE_SLUG_ADULT;
}

export function formatSlotTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return slotTimeFormatter.format(date);
}

export function formatAppointmentDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return appointmentDateFormatter.format(date).replace(/\s*г\.$/, "");
}

const SLOT_REASON_LABELS: Record<string, string> = {
  booked: "Занято",
  lunch: "Обед",
  past: "Время прошло",
  cutoff: "Нельзя записаться менее чем за 2 часа",
  horizon: "Далеко от текущей даты",
  exception: "Недоступно",
};

export type ParsedSlotList = {
  allSlots: SlotOption[];
  dayClosed: boolean;
};

/**
 * Accepts both the new `{slots, all_slots, day_closed}` payload and the
 * legacy `{slots}` shape (all listed starts are treated as available).
 */
export function parseSlotsPayload(data: unknown): ParsedSlotList {
  if (typeof data !== "object" || data === null) {
    return { allSlots: [], dayClosed: false };
  }
  const record = data as {
    slots?: unknown;
    all_slots?: unknown;
    day_closed?: unknown;
  };
  const dayClosed = record.day_closed === true;
  if (dayClosed) {
    return { allSlots: [], dayClosed: true };
  }

  if (Array.isArray(record.all_slots)) {
    const allSlots: SlotOption[] = [];
    for (const item of record.all_slots) {
      if (typeof item !== "object" || item === null) {
        continue;
      }
      const entry = item as {
        start_at?: unknown;
        available?: unknown;
        reason?: unknown;
      };
      if (typeof entry.start_at !== "string" || entry.start_at === "") {
        continue;
      }
      const available = entry.available === true;
      allSlots.push({
        start_at: entry.start_at,
        available,
        reason: available
          ? null
          : typeof entry.reason === "string"
            ? entry.reason
            : null,
      });
    }
    return { allSlots, dayClosed: false };
  }

  const slots = Array.isArray(record.slots)
    ? record.slots.filter((slot): slot is string => typeof slot === "string")
    : [];
  return {
    allSlots: slots.map((start_at) => ({
      start_at,
      available: true,
      reason: null,
    })),
    dayClosed: false,
  };
}

export function slotReasonLabel(reason: string | null): string {
  return (reason && SLOT_REASON_LABELS[reason]) || "Недоступно";
}

export function isTelegramDeepLink(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.startsWith("https://t.me/") &&
    value.length <= 2048
  );
}
