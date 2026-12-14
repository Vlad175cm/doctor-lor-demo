import { afterEach, describe, expect, it, vi } from "vitest";
import { adminRequest } from "./admin-client";

function respond(status: number, body: unknown) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      }),
    ),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("adminRequest error localization", () => {
  it.each([
    [
      "date_from must not be after date_to",
      "Дата начала не может быть позже даты окончания.",
    ],
    [
      "Selected service does not match patient type",
      "Услуга не соответствует типу пациента.",
    ],
    [
      "Selected service does not match visit type",
      "Услуга не соответствует типу приёма (первичный или повторный).",
    ],
    ["User not found", "Пользователь не найден."],
    ["Username is already taken", "Такой логин уже занят."],
    ["Cannot deactivate yourself", "Нельзя деактивировать собственную учётную запись."],
    ["Cannot delete yourself", "Нельзя удалить собственную учётную запись."],
    [
      "Cannot demote or deactivate the last active owner",
      "Нельзя понизить или деактивировать последнего активного владельца.",
    ],
    [
      "Cannot delete the last active owner",
      "Нельзя удалить последнего активного владельца.",
    ],
    ["Owner role required", "Действие доступно только владельцу."],
  ])("maps %s", async (detail, message) => {
    respond(422, { detail });

    await expect(adminRequest("/api/admin/appointments")).rejects.toMatchObject({
      status: 422,
      message,
    });
  });

  it("keeps an unknown detail as-is", async () => {
    respond(409, { detail: "Unexpected conflict" });

    await expect(adminRequest("/api/admin/services/1")).rejects.toMatchObject({
      status: 409,
      message: "Unexpected conflict",
    });
  });

  it("uses the generic fallback when the body has no message", async () => {
    respond(500, { unexpected: true });

    await expect(adminRequest("/api/admin/services")).rejects.toMatchObject({
      status: 500,
      message: "Не удалось выполнить запрос (500).",
    });
  });
});
