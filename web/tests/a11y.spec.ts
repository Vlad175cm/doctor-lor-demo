import AxeBuilder from "@axe-core/playwright";
import { test, expect, type Page } from "@playwright/test";
import type { AxeResults, Result } from "axe-core";
import {
  ADMIN_LOGIN_PATH,
  adminUrl,
  fulfillJson,
  login,
  openAccessibilityPanel,
  preparePanel,
} from "./helpers";

type Rgba = { r: number; g: number; b: number; a: number };

const PAGES = ["/", "/vrach", "/uslugi", "/zapis", "/kontakty", "/informaciya"];

const BOOKING_SERVICES = [
  {
    id: 101,
    slug: "consultation-adult-primary",
    code: "B01.028.001",
    name: "Первичная консультация врача-оториноларинголога (взрослая)",
    price: 1500,
    duration_min: 30,
    is_bookable_online: true,
    category: { slug: "consultations", name: "Консультации" },
    sort_order: 2,
  },
  {
    id: 102,
    slug: "consultation-child-primary",
    code: "B01.028.001",
    name: "Первичная консультация врача-оториноларинголога (детская)",
    price: 1200,
    duration_min: 30,
    is_bookable_online: true,
    category: { slug: "consultations", name: "Консультации" },
    sort_order: 1,
  },
  {
    id: 103,
    slug: "consultation-repeat",
    code: "B01.028.002",
    name: "Повторная консультация врача-оториноларинголога",
    price: 1000,
    duration_min: 20,
    is_bookable_online: true,
    category: { slug: "consultations", name: "Консультации" },
    sort_order: 3,
  },
];

const BOOKING_SLOTS = [
  "2026-12-15T10:00:00+03:00",
  "2026-12-15T10:30:00+03:00",
];

function isoDaysAgo(days: number): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Europe/Moscow",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const part = (type: string) => Number(parts.find((item) => item.type === type)?.value);
  const date = new Date(Date.UTC(part("year"), part("month") - 1, part("day") - days, 12));
  return date.toISOString().slice(0, 10);
}

async function mockBookingApi(page: Page) {
  await page.route("**/api/public/services", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(BOOKING_SERVICES),
    }),
  );
  await page.route("**/api/public/slots*", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ slots: BOOKING_SLOTS }),
    }),
  );
}

async function expectLoadedBookingForm(page: Page) {
  await expect(page.getByLabel("ФИО пациента")).toBeVisible();
  await expect(page.getByText("Загружаем форму записи…")).toHaveCount(0);
  await expect(page.locator("#main-content")).not.toContainText(
    "Онлайн-запись временно недоступна",
  );
}

function parseColor(value: string): Rgba | null {
  const rgb = value.match(/rgba?\(([^)]+)\)/);
  if (rgb) {
    const parts = rgb[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    if (parts.length < 3 || parts.some((part) => Number.isNaN(part))) {
      return null;
    }
    return { r: parts[0], g: parts[1], b: parts[2], a: parts[3] ?? 1 };
  }

  const srgb = value.match(/color\(srgb ([^)]+)\)/);
  if (srgb) {
    const parts = srgb[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    if (parts.length < 3 || parts.some((part) => Number.isNaN(part))) {
      return null;
    }
    return { r: parts[0] * 255, g: parts[1] * 255, b: parts[2] * 255, a: parts[3] ?? 1 };
  }

  return null;
}

function gradientColors(backgroundImage: string): Rgba[] {
  return [...backgroundImage.matchAll(/rgba?\([^)]+\)/g)]
    .map((match) => parseColor(match[0]))
    .filter((color): color is Rgba => color !== null && color.a > 0);
}

function composite(overlay: Rgba, base: Rgba): Rgba {
  return {
    r: overlay.r * overlay.a + base.r * (1 - overlay.a),
    g: overlay.g * overlay.a + base.g * (1 - overlay.a),
    b: overlay.b * overlay.a + base.b * (1 - overlay.a),
    a: 1,
  };
}

function luminance({ r, g, b }: Rgba): number {
  const channel = (value: number) => {
    const normalized = value / 255;
    return normalized <= 0.03928
      ? normalized / 12.92
      : ((normalized + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrastRatio(foreground: Rgba, background: Rgba): number {
  const lighter = Math.max(luminance(foreground), luminance(background));
  const darker = Math.min(luminance(foreground), luminance(background));
  return (lighter + 0.05) / (darker + 0.05);
}

async function expectPanelTextContrast(page: Page) {
  const panels = page.locator(".panel-brand, .panel-accent");
  const count = await panels.count();

  for (let index = 0; index < count; index += 1) {
    const style = await panels.nth(index).evaluate((element) => {
      const computed = getComputedStyle(element);
      return {
        color: computed.color,
        backgroundImage: computed.backgroundImage,
        backgroundColor: computed.backgroundColor,
      };
    });

    const foreground = parseColor(style.color);
    expect(foreground, "panel text color").not.toBeNull();

    const gradients = gradientColors(style.backgroundImage);
    const solids = gradients.filter((color) => color.a >= 0.999);
    const overlays = gradients.filter((color) => color.a < 0.999);
    const base =
      solids.length > 0 ? solids : style.backgroundColor ? [parseColor(style.backgroundColor)] : [];
    const backgrounds = base.filter((color): color is Rgba => color !== null);
    expect(backgrounds.length, "panel has a resolvable background").toBeGreaterThan(0);

    for (const background of backgrounds) {
      for (const overlay of overlays) {
        const effective = overlay ? composite(overlay, background) : background;
        expect(
          contrastRatio(foreground as Rgba, effective),
          `panel contrast for ${style.backgroundImage || style.backgroundColor}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
      if (overlays.length === 0) {
        expect(contrastRatio(foreground as Rgba, background)).toBeGreaterThanOrEqual(4.5);
      }
    }
  }
}

async function expectIncompleteCovered(page: Page, results: AxeResults) {
  const contrastIncomplete = results.incomplete.filter((result) => result.id === "color-contrast");
  const targets = contrastIncomplete.flatMap((result: Result) =>
    result.nodes.flatMap((node) => {
      const messages = node.any
        .map((check) => (check.data as { messageKey?: string } | undefined)?.messageKey)
        .filter(Boolean)
        .join(",");
      return (Array.isArray(node.target) ? node.target : [node.target]).map((selector) => ({
        selector: String(selector),
        messages,
      }));
    }),
  );

  const uncovered: string[] = [];

  for (const { selector, messages } of targets) {
    const info = await page.evaluate((sel) => {
      const element = document.querySelector(sel);
      if (!element) {
        return { covered: false, kind: "missing", reason: "missing", color: "", background: "" };
      }
      if (element.closest(".panel-brand, .panel-accent")) {
        return { covered: true, kind: "panel", reason: "", color: "", background: "" };
      }
      const surface = element.closest(".glass, .chip, .card");
      if (surface) {
        const computed = getComputedStyle(element);
        const kind = surface.classList.contains("chip")
          ? "chip"
          : surface.classList.contains("glass")
            ? "glass"
            : "card";
        return {
          covered: true,
          kind,
          reason: "",
          color: computed.color,
          background: getComputedStyle(surface).backgroundColor,
        };
      }
      return {
        covered: false,
        kind: "other",
        reason: `outside checked surfaces: ${element.className}`,
        color: "",
        background: "",
      };
    }, selector);

    if (!info.covered) {
      uncovered.push(`${selector} (${info.reason}) [${messages}]`);
      continue;
    }

    if (info.kind === "glass" || info.kind === "chip" || info.kind === "card") {
      const foreground = parseColor(info.color);
      const background = parseColor(info.background);
      expect(foreground, selector).not.toBeNull();
      expect(background, selector).not.toBeNull();
      expect(
        contrastRatio(foreground as Rgba, background as Rgba),
        `${info.kind} contrast for ${selector}`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  }

  expect(uncovered, "color-contrast incomplete outside checked surfaces").toEqual([]);
  await expectPanelTextContrast(page);
}

async function analyzePage(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  const violations = results.violations.map((violation) => ({
    id: violation.id,
    targets: violation.nodes.map((node) => node.target.join(" ")),
  }));

  expect(violations).toEqual([]);
  await expectIncompleteCovered(page, results);
}

/** Admin screens use their own surfaces; assert real violations only. */
async function analyzeAdminPage(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  const violations = results.violations.map((violation) => ({
    id: violation.id,
    targets: violation.nodes.map((node) => node.target.join(" ")),
  }));

  expect(violations).toEqual([]);
}

const ADMIN_ROWS = Array.from({ length: 3 }, (_, index) => ({
  id: index + 1,
  category_id: 1,
  category_name: "Консультации",
  slug: `service-${index + 1}`,
  code: `CODE${index + 1}`,
  name: `Услуга ${index + 1}`,
  price: 1000 + index,
  duration_min: 30,
  is_bookable_online: true,
  is_active: true,
  seed_managed: true,
  sort_order: index,
}));

test.describe("WCAG AA", () => {
  test("gate page has no axe violations", async ({ page }) => {
    await page.goto("/gate");
    await analyzePage(page);
  });

  test("public pages have no axe violations", async ({ page }) => {
    await mockBookingApi(page);
    await login(page);

    for (const path of PAGES) {
      await page.goto(path);
      if (path === "/zapis") {
        await expectLoadedBookingForm(page);
      }
      await analyzePage(page);
    }
  });

  test("booking form has no axe violations in a clean and an error state", async ({ page }) => {
    await mockBookingApi(page);
    await login(page);
    await page.goto("/zapis");
    await expectLoadedBookingForm(page);

    await analyzePage(page);

    await page.getByRole("button", { name: "Ребёнок" }).click();
    await page.getByLabel("ФИО ребёнка").fill("И");
    await page.getByLabel("ФИО ребёнка").blur();
    await page.locator("#booking-email").fill("not-an-email");
    await page.locator("#booking-email").blur();
    await page.getByLabel("Дата рождения ребёнка").fill(isoDaysAgo(5));
    await page.getByLabel("ФИО законного представителя").fill("И");
    await page.getByLabel("ФИО законного представителя").blur();

    await expect(page.getByText("Укажите ФИО.")).toBeVisible();
    await expect(page.getByText("Проверьте адрес электронной почты.")).toBeVisible();
    await expect(
      page.getByText("Онлайн-запись для детей — с 1 месяца. Проверьте дату рождения."),
    ).toBeVisible();
    await expect(page.getByText("Укажите ФИО законного представителя.")).toBeVisible();

    await page.evaluate(() => window.scrollTo(0, 0));
    await analyzePage(page);
  });

  test("open accessibility panel has no axe violations", async ({ page }) => {
    await login(page);
    await page.goto("/");
    await openAccessibilityPanel(page);

    await expect(page.getByRole("dialog", { name: "Настройки отображения" })).toBeVisible();
    await analyzePage(page);
  });

  test.describe("390px viewport", () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test("public pages have no axe violations at 390px", async ({ page }) => {
      await mockBookingApi(page);
      await login(page);

      for (const path of PAGES) {
        await page.goto(path);
        if (path === "/zapis") {
          await expectLoadedBookingForm(page);
        }
        await analyzePage(page);
      }
    });
  });
});

for (const viewport of [
  { width: 1280, height: 900 },
  { width: 390, height: 844 },
]) {
  test.describe(`admin accessibility at ${viewport.width}px`, () => {
    test.use({ viewport });

    test("login screen has no axe violations", async ({ page }) => {
      await login(page);
      await page.goto(ADMIN_LOGIN_PATH);
      await expect(page.getByRole("heading", { name: "Админ-панель" })).toBeVisible();
      await analyzeAdminPage(page);
    });

    test("dashboard has no axe violations", async ({ page }) => {
      await preparePanel(page);
      await page.route("**/api/admin/dashboard", (route) =>
        fulfillJson(route, 200, {
          today: 3,
          week: 12,
          upcoming: 5,
          cancelled: 1,
          by_status: { confirmed: 10, cancelled: 1, completed: 2, no_show: 0 },
        }),
      );
      await page.goto(adminUrl());
      await expect(page.getByRole("heading", { name: "Обзор" })).toBeVisible();
      await analyzeAdminPage(page);
    });

    test("services table has no axe violations", async ({ page }) => {
      await preparePanel(page);
      await page.route(/\/api\/admin\/services(\/[0-9]+)?(\?.*)?$/, (route) =>
        fulfillJson(route, 200, ADMIN_ROWS),
      );
      await page.goto(adminUrl("/services"));
      await expect(page.getByTestId("service-row")).toHaveCount(ADMIN_ROWS.length);
      await analyzeAdminPage(page);
    });
  });
}
