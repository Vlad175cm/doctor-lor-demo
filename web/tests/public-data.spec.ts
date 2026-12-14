import { test, expect, type APIRequestContext } from "@playwright/test";
import { login } from "./helpers";

const apiBase = process.env.PUBLIC_DATA_API_URL ?? "";

async function setMockMode(
  request: APIRequestContext,
  mode: "ok" | "fail",
): Promise<void> {
  const response = await request.get(`${apiBase}/__mode/${mode}`);
  expect(response.ok()).toBeTruthy();
}

test.describe("public content edited in the admin panel", () => {
  test.skip(
    !apiBase,
    "requires the mock public API — run with playwright.public-data.config.ts",
  );

  test.afterEach(async ({ request }) => {
    if (apiBase) {
      await request.get(`${apiBase}/__mode/ok`).catch(() => undefined);
    }
  });

  test("edited hero, contacts and price appear on public pages", async ({
    page,
    request,
  }) => {
    await setMockMode(request, "ok");
    await login(page);

    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      "Обновлённый заголовок главной",
    );
    await expect(page.getByText("Обновлённый подзаголовок из админки.")).toBeVisible();
    await expect(page.getByText("Записаться онлайн").first()).toBeVisible();
    await expect(page.getByText(/4\s*321\s*₽/).first()).toBeVisible();

    await page.goto("/uslugi");
    await expect(page.locator("[data-service]")).toHaveCount(6);
    const adultConsultation = page.locator(
      '[data-service="pervichnaya-konsultaciya-vzroslaya"]',
    );
    await expect(adultConsultation).toContainText(/4\s*321\s*₽/);
    await expect(adultConsultation).toContainText("45 мин");
    await expect(page.getByText("6 позиций").first()).toBeVisible();

    await page.goto("/kontakty");
    await expect(
      page.getByText("152020, Ярославская обл., г. Переславль-Залесский, ул. Новая, д. 9").first(),
    ).toBeVisible();
    await expect(page.getByText("+7 (900) 111-22-33").first()).toBeVisible();
    await expect(page.getByText("edited@example.ru").first()).toBeVisible();
    await expect(page.getByText("09:00–18:00").first()).toBeVisible();
  });

  test("API failure keeps the static fallback on every page", async ({
    page,
    request,
  }) => {
    await setMockMode(request, "fail");
    await login(page);

    await expect(page.getByRole("heading", { level: 1 })).toContainText("ЛОР-кабинет");
    await expect(page.getByRole("heading", { level: 1 })).not.toContainText(
      "Обновлённый заголовок",
    );
    await expect(page.getByText(/1\s*500\s*₽/).first()).toBeVisible();

    await page.goto("/uslugi");
    await expect(page.locator("[data-service]")).toHaveCount(32);
    await expect(
      page.locator('[data-service="pervichnaya-konsultaciya-vzroslaya"]'),
    ).toContainText(/1\s*500\s*₽/);

    await page.goto("/kontakty");
    const main = page.locator("#main-content");
    await expect(main.getByText("+7 (48535) 6-01-06").first()).toBeVisible();
    await expect(main.getByText("10:00–19:00").first()).toBeVisible();
  });
});
