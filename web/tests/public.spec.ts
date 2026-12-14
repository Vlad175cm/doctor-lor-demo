import { test, expect } from "@playwright/test";
import { login, openAccessibilityPanel } from "./helpers";

const publicPaths = [
  "/",
  "/vrach",
  "/uslugi",
  "/zapis",
  "/informaciya",
  "/informaciya/politika",
  "/kontakty",
  "/karta-sajta",
  "/poisk",
];

test.describe("public pages", () => {
  test.beforeEach(async ({ page }) => {
    await login(page);
  });

  test("home renders key blocks, noindex and the development banner", async ({ page }) => {
    await page.goto("/");

    await expect(page.getByRole("heading", { level: 1 })).toContainText("ЛОР-кабинет");
    await expect(page.getByRole("heading", { name: "Популярные услуги" })).toBeVisible();
    await expect(page.locator("body")).not.toContainText("Сайт в разработке");
    await expect(page.getByText("Имеются противопоказания.").first()).toBeVisible();
    await expect(page.getByText("Врач принимает взрослых и детей с первого месяца жизни.")).toBeVisible();

    const robots = page.locator('meta[name="robots"]').first();
    await expect(robots).toHaveAttribute("content", /noindex/);
    await expect(robots).toHaveAttribute("content", /nofollow/);
  });

  test("home has a text-first hero with a single doctor photo", async ({ page }) => {
    await page.goto("/");

    await expect(page.locator("#main-content img")).toHaveCount(1);
    await expect(page.locator("#main-content img").first()).toHaveAttribute("src", /doctor/);
    await expect(page.locator("#main-content")).not.toContainText(/4,9/);
    await expect(page.locator("#main-content")).not.toContainText(/280 оценок/);
    await expect(page.locator("#main-content")).not.toContainText(/140 отзывов/);
    await expect(page.locator("#main-content")).not.toContainText(/рейтинг/i);
    await expect(page.locator("#main-content")).not.toContainText(/отзыв/i);
  });

  test("accessibility panel changes settings, persists them and restores focus", async ({ page }) => {
    await page.goto("/");

    const trigger = page.getByRole("button", { name: "Для слабовидящих" });
    await expect(trigger).toHaveAttribute("aria-expanded", "false");

    await openAccessibilityPanel(page);
    await expect(trigger).toHaveAttribute("aria-expanded", "true");

    await page.getByRole("button", { name: "Крупный", exact: true }).click();
    await expect(page.locator("html")).toHaveClass(/a11y-font-1/);

    await page.mouse.click(20, 320);
    await expect(page.getByRole("dialog", { name: "Настройки отображения" })).toBeHidden();
    await expect(trigger).toBeFocused();
    await expect(trigger).toHaveAttribute("aria-expanded", "false");

    await page.reload();
    await expect(page.locator("html")).toHaveClass(/a11y-font-1/);

    await openAccessibilityPanel(page);
    await expect(page.getByRole("button", { name: "Крупный", exact: true })).toHaveAttribute("aria-pressed", "true");

    await page.getByRole("button", { name: "Сбросить настройки" }).click();
    await expect(page.locator("html")).not.toHaveClass(/a11y-font-1/);
  });

  test("doctor page shows verified facts and accepts children from one month", async ({ page }) => {
    await page.goto("/vrach");

    await expect(page.getByRole("heading", { name: "Лызлов Василий Михайлович" })).toBeVisible();
    await expect(page.getByText("Ярославская государственная медицинская академия")).toBeVisible();
    await expect(page.getByText("с 1 месяца").first()).toBeVisible();
    await expect(page.getByText("Документы об образовании и аккредитации уточняются.")).toHaveCount(0);
    await expect(page.locator("#main-content")).not.toContainText(/демо/i);
  });

  test("services page lists 32 rows, no code count and correct prices", async ({ page }) => {
    await page.goto("/uslugi");

    await expect(page.getByRole("heading", { name: "Услуги и цены" })).toBeVisible();
    await expect(page.getByText("Прайс от 14.09.2026")).toBeVisible();
    await expect(page.getByText("32 позиции").first()).toBeVisible();
    await expect(page.locator("#main-content")).not.toContainText(/24\s*код/i);

    const cards = page.locator("[data-service]");
    await expect(cards).toHaveCount(32);

    const filters = page.getByRole("group", { name: "Фильтр по категориям" });
    await expect(filters.getByRole("button", { name: /^Все услуги/ })).toContainText("32");
    await expect(filters.getByRole("button", { name: /^Консультации/ })).toContainText("4");
    await expect(filters.getByRole("button", { name: /^Диагностика/ })).toContainText("4");
    await expect(filters.getByRole("button", { name: /^Процедуры/ })).toContainText("24");

    await filters.getByRole("button", { name: /^Процедуры/ }).click();
    await expect(cards).toHaveCount(24);
    await filters.getByRole("button", { name: /^Все услуги/ }).click();
    await expect(cards).toHaveCount(32);

    await page.getByLabel("Найти услугу").fill("тимпанометрия");
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toContainText("Тимпанометрия");
    await page.getByLabel("Найти услугу").fill("");
    await expect(cards).toHaveCount(32);

    const slugs = await cards.evaluateAll((elements) =>
      elements.map((element) => element.getAttribute("data-slug")),
    );
    expect(new Set(slugs).size).toBe(32);

    const card = (slug: string) => page.locator(`[data-slug="${slug}"]`);
    await expect(card("pervichnaya-konsultaciya-vzroslaya")).toContainText(/1\s*500\s*₽/);
    await expect(card("pervichnaya-konsultaciya-detskaya")).toContainText(/1\s*200\s*₽/);
    await expect(card("povtornaya-konsultaciya")).toContainText(/1\s*000\s*₽/);

    await expect(card("kateterizaciya-sluhovoj-truby-odna-storona")).toContainText(/1\s*500\s*₽/);
    await expect(card("kateterizaciya-sluhovoj-truby-dve-storony")).toContainText(/2\s*500\s*₽/);
    await expect(card("udalenie-sernoj-probki-odna-storona")).toContainText(/1\s*000\s*₽/);
    await expect(card("udalenie-sernyh-probok-dve-storony")).toContainText(/1\s*500\s*₽/);

    const surdologist = card("konsultaciya-surdologa");
    await expect(surdologist).toHaveAttribute("data-bookable", "false");
    await expect(surdologist.getByText("Онлайн-запись")).toHaveCount(0);
    await expect(surdologist.getByRole("link", { name: "Уточнить" })).toHaveAttribute("href", /^tel:/);
  });

  test("contacts page has address, phones and hours without lunch", async ({ page }) => {
    await page.goto("/kontakty");

    await expect(page.getByRole("heading", { name: "Контакты", level: 1 })).toBeVisible();
    const main = page.locator("#main-content");
    await expect(main.getByText("+7 (48535) 6-01-06").first()).toBeVisible();
    await expect(main.getByText("Ростовская, д. 6").first()).toBeVisible();
    await expect(main.getByText("10:00–19:00").first()).toBeVisible();
    await expect(main).not.toContainText(/13:00[–-]13:15/);
    await expect(main).not.toContainText(/обед/i);
  });

  test("information hub and legal document render without demo warnings", async ({ page }) => {
    await page.goto("/informaciya");
    await expect(page.getByRole("heading", { name: "Информация" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Политика обработки персональных данных", exact: true })).toBeVisible();
    await expect(page.locator("#main-content")).not.toContainText(/демо/i);

    await page.getByRole("link", { name: "Политика обработки персональных данных", exact: true }).click();
    await expect(page).toHaveURL(/\/informaciya\/politika$/);
    await expect(page.getByRole("heading", { name: "Политика обработки персональных данных" })).toBeVisible();
    await expect(page.getByText("1. Общие положения")).toBeVisible();
    await expect(page.locator("#main-content")).not.toContainText(/демо/i);
    await expect(page.locator("#main-content")).not.toContainText(/проверка юристом/i);
  });

  test("booking page keeps the one-month rule and no demo copy", async ({ page }) => {
    await page.goto("/zapis");

    await expect(page.getByRole("heading", { name: "Запись на приём" })).toBeVisible();
    await expect(page.getByText("Дети принимаются с 1 месяца.")).toBeVisible();
    await expect(page.locator("#main-content")).not.toContainText(/демо/i);
    await expect(page.locator("#main-content")).not.toContainText(/13:00[–-]13:15/);
  });

  test("search finds a service and has no demo wording", async ({ page }) => {
    await page.goto("/poisk?q=%D1%82%D0%B8%D0%BC%D0%BF%D0%B0%D0%BD%D0%BE%D0%BC%D0%B5%D1%82%D1%80%D0%B8%D1%8F");

    await expect(page.getByRole("heading", { name: "Поиск" })).toBeVisible();
    await expect(page.getByRole("link", { name: /Тимпанометрия/ })).toBeVisible();
    await expect(page.locator("#main-content")).not.toContainText(/демо/i);
  });

  test("sitemap lists pages and services without the code count", async ({ page }) => {
    await page.goto("/karta-sajta");

    await expect(page.getByRole("heading", { name: "Карта сайта" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Врач" }).first()).toBeVisible();
    await expect(page.getByText("32 позиции в прайсе")).toBeVisible();
    await expect(page.locator("#main-content")).not.toContainText(/24\s*код/i);
    await expect(page.locator("#main-content")).not.toContainText(/демо/i);
  });

  test("no public page shows demo, rating, review, lunch or code-count wording", async ({ page }) => {
    for (const path of publicPaths) {
      await page.goto(path);
      const main = page.locator("#main-content");
      await expect(main, path).not.toContainText(/демо/i);
      await expect(main, path).not.toContainText(/24\s*код/i);
      await expect(main, path).not.toContainText(/13:00[–-]13:15/);
      await expect(main, path).not.toContainText(/4,9/);
      await expect(main, path).not.toContainText(/отзыв/i);
      await expect(main, path).not.toContainText(/рейтинг/i);
    }
  });

  test("robots.txt disallows everything", async ({ request }) => {
    const response = await request.get("/robots.txt");

    expect(response.status()).toBe(200);
    expect(await response.text()).toContain("Disallow: /");
  });
});

test.describe("mobile header", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("keeps the CTA visible and opens the burger menu", async ({ page }) => {
    await login(page);
    await page.goto("/");

    await expect(page.getByRole("banner").getByRole("link", { name: "Записаться" })).toBeVisible();

    const burger = page.getByRole("button", { name: "Открыть меню" });
    await expect(burger).toBeVisible();
    await burger.click();

    await expect(page.getByRole("navigation", { name: "Мобильная навигация" })).toBeVisible();

    await openAccessibilityPanel(page);
    await expect(page.getByRole("dialog", { name: "Настройки отображения" })).toBeVisible();
  });

  test("returns focus to the burger after closing the accessibility panel", async ({ page }) => {
    await login(page);
    await page.goto("/");

    const burger = page.getByRole("button", { name: "Открыть меню" });
    const dialog = page.getByRole("dialog", { name: "Настройки отображения" });
    const mobileNav = page.getByRole("navigation", { name: "Мобильная навигация" });

    await burger.click();
    await openAccessibilityPanel(page);
    await expect(dialog).toBeVisible();
    await expect(mobileNav).toBeHidden();

    await page.getByRole("button", { name: "Закрыть настройки" }).click();
    await expect(dialog).toBeHidden();
    await expect(burger).toBeVisible();
    await expect(burger).toBeFocused();
  });

  test("Escape closes the accessibility panel and the mobile menu back to the burger", async ({ page }) => {
    await login(page);
    await page.goto("/");

    const burger = page.getByRole("button", { name: "Открыть меню" });
    const dialog = page.getByRole("dialog", { name: "Настройки отображения" });
    const mobileNav = page.getByRole("navigation", { name: "Мобильная навигация" });

    await burger.click();
    await openAccessibilityPanel(page);
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(burger).toBeFocused();

    await burger.click();
    await expect(mobileNav).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(mobileNav).toBeHidden();
    await expect(burger).toBeFocused();
  });
});
