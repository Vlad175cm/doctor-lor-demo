import { describe, expect, it } from "vitest";
import {
  channelLabels,
  notificationDeliveryText,
  notificationKindLabels,
  notificationStatusLabels,
} from "./admin-format";

describe("notification labels", () => {
  it("maps the Telegram channel and new-booking kind", () => {
    expect(channelLabels.telegram).toBe("Telegram");
    expect(notificationKindLabels.admin_new_booking).toBe("Новая запись");
  });

  it("maps new delivery statuses and keeps legacy mock labels", () => {
    expect(notificationStatusLabels.planned).toBe("Запланировано");
    expect(notificationStatusLabels.sending).toBe("Отправляется");
    expect(notificationStatusLabels.sent).toBe("Отправлено");
    expect(notificationStatusLabels.failed).toBe("Ошибка");
    expect(notificationStatusLabels.mock_planned).toBe("Запланировано (mock)");
    expect(notificationStatusLabels.mock_sent).toBe("Отправлено (mock)");
    expect(notificationStatusLabels.skipped).toBe("Пропущено");
  });
});

describe("notificationDeliveryText", () => {
  it("formats sent_at and attempts", () => {
    expect(
      notificationDeliveryText({
        sent_at: "2026-12-16T10:00:00+03:00",
        failed_at: null,
        attempts: 1,
        error: null,
      }),
    ).toEqual({
      primary: "Отправлено: 16.12.2026 10:00",
      attempts: "Попыток: 1",
      error: null,
    });
  });

  it("prefers failed_at when there is no sent_at and exposes attempts/error", () => {
    expect(
      notificationDeliveryText({
        sent_at: null,
        failed_at: "2026-12-16T10:05:00+03:00",
        attempts: 3,
        error: "Telegram API 500",
      }),
    ).toEqual({
      primary: "Ошибка: 16.12.2026 10:05",
      attempts: "Попыток: 3",
      error: "Telegram API 500",
    });
  });

  it("shows a dash without attempts/error for a planned legacy row", () => {
    expect(
      notificationDeliveryText({
        sent_at: null,
        failed_at: null,
        attempts: 0,
        error: null,
      }),
    ).toEqual({ primary: "—", attempts: null, error: null });
  });

  it("keeps an error alongside a sent timestamp", () => {
    expect(
      notificationDeliveryText({
        sent_at: "2026-12-16T10:00:00+03:00",
        failed_at: null,
        attempts: 2,
        error: "retry note",
      }),
    ).toEqual({
      primary: "Отправлено: 16.12.2026 10:00",
      attempts: "Попыток: 2",
      error: "retry note",
    });
  });

  it("ignores chat_id even if a caller passes one", () => {
    const withChatId = {
      sent_at: "2026-12-16T10:00:00+03:00",
      failed_at: null,
      attempts: 1,
      error: null,
      chat_id: -5309809779,
    };
    const result = notificationDeliveryText(withChatId);

    expect(result).toEqual({
      primary: "Отправлено: 16.12.2026 10:00",
      attempts: "Попыток: 1",
      error: null,
    });
    expect(result).not.toHaveProperty("chat_id");
    expect(JSON.stringify(result)).not.toContain("5309809779");
  });
});
