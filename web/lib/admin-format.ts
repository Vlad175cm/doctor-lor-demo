import type {
  AdminNotification,
  AppointmentStatus,
  NotificationChannel,
  NotificationKind,
  NotificationStatus,
} from "@/lib/admin-types";

const MOSCOW = "Europe/Moscow";
const priceFormatter = new Intl.NumberFormat("ru-RU");

export const weekdayLabels = [
  "Понедельник",
  "Вторник",
  "Среда",
  "Четверг",
  "Пятница",
  "Суббота",
  "Воскресенье",
] as const;

export const shortWeekdayLabels = ["пн", "вт", "ср", "чт", "пт", "сб", "вс"] as const;

export const statusLabels: Record<AppointmentStatus, string> = {
  confirmed: "Подтверждена",
  cancelled: "Отменена",
  completed: "Завершена",
  no_show: "Не пришёл",
};

export const statusTone: Record<AppointmentStatus, string> = {
  confirmed: "confirmed",
  cancelled: "cancelled",
  completed: "completed",
  no_show: "no-show",
};

export const channelLabels: Record<NotificationChannel, string> = {
  sms: "SMS",
  email: "Email",
  max: "MAX",
  telegram: "Telegram",
};

export const notificationKindLabels: Record<NotificationKind, string> = {
  confirmation: "Подтверждение",
  reminder_24h: "Напоминание за 24 ч",
  reminder_1h: "Напоминание за 1 ч",
  admin_new_booking: "Новая запись",
};

export const notificationStatusLabels: Record<NotificationStatus, string> = {
  planned: "Запланировано",
  sending: "Отправляется",
  sent: "Отправлено",
  failed: "Ошибка",
  mock_planned: "Запланировано (mock)",
  mock_sent: "Отправлено (mock)",
  skipped: "Пропущено",
};

export function formatPrice(price: number): string {
  return `${priceFormatter.format(price)} ₽`;
}

/** Today in the clinic timezone as YYYY-MM-DD (the value of an <input type=date>). */
export function todayInMoscow(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: MOSCOW,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const pick = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${pick("year")}-${pick("month")}-${pick("day")}`;
}

/** ISO datetime → YYYY-MM-DD in the clinic timezone. */
export function moscowDateValue(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return todayInMoscow();
  }
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: MOSCOW,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const pick = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${pick("year")}-${pick("month")}-${pick("day")}`;
}

export function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return new Intl.DateTimeFormat("ru-RU", {
    timeZone: MOSCOW,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "--:--";
  }
  return new Intl.DateTimeFormat("ru-RU", {
    timeZone: MOSCOW,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

export function formatDateTime(iso: string): string {
  return `${formatDate(iso)} ${formatTime(iso)}`;
}

export type NotificationDeliveryView = {
  primary: string;
  attempts: string | null;
  error: string | null;
};

/**
 * Formats the delivery details column without exposing chat_id or other
 * recipient identifiers. Unknown/legacy payloads safely render a dash.
 */
export function notificationDeliveryText(
  item: Pick<AdminNotification, "sent_at" | "failed_at" | "attempts" | "error">,
): NotificationDeliveryView {
  const primary = item.sent_at
    ? `Отправлено: ${formatDateTime(item.sent_at)}`
    : item.failed_at
      ? `Ошибка: ${formatDateTime(item.failed_at)}`
      : "—";
  const attempts =
    typeof item.attempts === "number" && item.attempts > 0
      ? `Попыток: ${item.attempts}`
      : null;
  return {
    primary,
    attempts,
    error: typeof item.error === "string" && item.error ? item.error : null,
  };
}

/** Formats a plain YYYY-MM-DD value without applying a timezone. */
export function formatPlainDate(value: string): string {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) {
    return value;
  }
  return `${match[3]}.${match[2]}.${match[1]}`;
}

/** "13:00:00" → "13:00". */
export function hhmm(value: string | null | undefined): string {
  return value ? value.slice(0, 5) : "";
}

/** Minutes from midnight in the clinic timezone for an ISO datetime. */
export function moscowMinutes(iso: string): number {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return 0;
  }
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: MOSCOW,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const pick = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  return pick("hour") * 60 + pick("minute");
}

export function minutesToHhmm(total: number): string {
  const hours = Math.floor(total / 60) % 24;
  const minutes = total % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

/** "10:00" or "10:00:00" → "10:00:00" for the API. */
export function toApiTime(value: string): string {
  return value.length === 5 ? `${value}:00` : value;
}

export function addDays(date: string, delta: number): string {
  const parsed = new Date(`${date}T12:00:00Z`);
  parsed.setUTCDate(parsed.getUTCDate() + delta);
  return parsed.toISOString().slice(0, 10);
}

/** API weekday 0 = Monday … 6 = Sunday. */
export function apiWeekday(date: string): number {
  const parsed = new Date(`${date}T12:00:00Z`);
  return (parsed.getUTCDay() + 6) % 7;
}
