import { test, expect, type Page } from "@playwright/test";
import { buildDays, dateInTimezone, shiftMonth } from "../lib/booking";
import { login } from "./helpers";

const PHONE_LABEL = "+7 (48535) 6-01-06";
const PHONE_HREF = "tel:+74853560106";

const TODAY = dateInTimezone(new Date());
const FIRST_DAY = buildDays(TODAY)[1]?.iso ?? TODAY;
const SLOT_DATE = FIRST_DAY;
const SLOTS = [
  `${SLOT_DATE}T10:00:00+03:00`,
  `${SLOT_DATE}T10:30:00+03:00`,
  `${SLOT_DATE}T11:00:00+03:00`,
];

const SERVICES = [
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

const ADULT_APPOINTMENT = {
  public_id: "11111111-1111-4111-8111-111111111111",
  status: "confirmed",
  service_id: 101,
  service_name: "Первичная консультация врача-оториноларинголога (взрослая)",
  price: 1500,
  duration_min: 30,
  doctor_name: "Лызлов Василий Михайлович",
  patient_name: "Иванов Иван Иванович",
  patient_phone: "+79000000000",
  patient_email: null,
  patient_type: "adult",
  patient_birth_date: null,
  guardian_name: null,
  is_first_visit: true,
  start_at: SLOTS[0],
  end_at: `${SLOT_DATE}T10:30:00+03:00`,
  created_at: "2026-12-14T10:00:00+03:00",
};

const CHILD_APPOINTMENT = {
  ...ADULT_APPOINTMENT,
  public_id: "22222222-2222-4222-8222-222222222222",
  service_id: 102,
  service_name: "Первичная консультация врача-оториноларинголога (детская)",
  price: 1200,
  patient_name: "Петров Пётр Петрович",
  patient_phone: "+79001112233",
  patient_type: "child",
  patient_birth_date: "2020-05-05",
  guardian_name: "Петрова Анна Сергеевна",
};

type SubmittedPayload = {
  service_id: number;
  patient_name: string;
  patient_phone: string;
  patient_email?: string;
  patient_type: "adult" | "child";
  patient_birth_date?: string;
  guardian_name?: string;
  is_first_visit: boolean;
  start_at: string;
  consents: { pd: boolean; reminders: boolean; telegram: boolean };
};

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

function addDays(iso: string, days: number): string {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days, 12)).toISOString().slice(0, 10);
}

type SlotRequest = { date: string; serviceId: number };

async function mockServices(page: Page) {
  await page.route("**/api/public/services", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(SERVICES),
    }),
  );
}

async function mockSlots(
  page: Page,
  {
    expectedDate = SLOT_DATE,
    onRequest,
    response,
  }: {
    expectedDate?: string;
    onRequest?: (request: SlotRequest) => void;
    response?: (date: string) => unknown;
  } = {},
) {
  await page.route("**/api/public/slots*", (route) => {
    const url = new URL(route.request().url());
    const date = url.searchParams.get("date") ?? "";
    const serviceId = Number(url.searchParams.get("service_id"));

    expect(date, "slots date query").toBe(expectedDate);
    expect(date, "slots date query format").toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(serviceId, "slots service_id query").toBeGreaterThan(0);
    onRequest?.({ date, serviceId });

    const body = response
      ? response(date)
      : {
          slots: [
            `${date}T10:00:00+03:00`,
            `${date}T10:30:00+03:00`,
            `${date}T11:00:00+03:00`,
          ],
        };

    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(body),
    });
  });
}

async function fillAdult(page: Page, { consent = true } = {}) {
  await page.getByRole("button", { name: "10:00", exact: true }).click();
  await page.getByLabel("ФИО пациента").fill("Иванов Иван Иванович");
  await page.locator("#booking-phone").fill("8 (900) 000-00-00");
  if (consent) {
    await page.getByLabel("Даю согласие на обработку персональных данных").check();
  }
}

test.describe("booking", () => {
  test.beforeEach(async ({ page }) => {
    await login(page);
  });

  test("shows the form, working hours and phone fallback, no Sundays", async ({ page }) => {
    await mockServices(page);
    await mockSlots(page);

    await page.goto("/zapis");

    await expect(page.getByRole("heading", { name: "Запись на приём", level: 1 })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Кто пациент" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Взрослый" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Ребёнок" })).toBeVisible();
    await expect(page.getByLabel("ФИО пациента")).toHaveAttribute("maxlength", "200");
    await expect(page.locator("#booking-email")).toHaveAttribute("maxlength", "254");
    await expect(page.locator("#main-content").getByText(PHONE_LABEL).first()).toBeVisible();
    await expect(page.getByText("Дети принимаются с 1 месяца.")).toBeVisible();
    await expect(page.locator('[data-day][data-weekday="0"]')).toHaveCount(0);

    const prices = page.getByTestId("booking-prices");
    await expect(prices).toHaveAttribute("data-source", "api");
    await expect(prices).toContainText(/1\s*200\s*₽/);
    await expect(prices).toContainText("30 минут");

    const main = page.locator("#main-content");
    await expect(main).not.toContainText(/демо/i);
  });

  test("books an adult first visit and shows the confirmation with price 1500", async ({
    page,
  }) => {
    await mockServices(page);
    await mockSlots(page);

    const submitted: SubmittedPayload[] = [];
    await page.route("**/api/public/appointments", async (route) => {
      submitted.push(route.request().postDataJSON() as SubmittedPayload);
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify(ADULT_APPOINTMENT),
      });
    });

    await page.goto("/zapis");

    const submit = page.getByRole("button", { name: "Записаться на приём" });
    await fillAdult(page);
    await expect(submit).toBeEnabled();
    await submit.click();

    const confirmation = page.getByTestId("booking-confirmation");
    await expect(confirmation.getByRole("heading", { name: "Вы записаны" })).toBeVisible();
    await expect(
      confirmation.getByText("Первичная консультация врача-оториноларинголога (взрослая)"),
    ).toBeVisible();
    await expect(confirmation.getByText(/1\s*500\s*₽/)).toBeVisible();
    await expect(confirmation.getByText(/Ростовская, д\. 6/)).toBeVisible();
    await expect(confirmation.getByText(ADULT_APPOINTMENT.public_id)).toBeVisible();

    await expect(confirmation.getByRole("link", { name: "На главную" })).toHaveAttribute("href", "/");
    await expect(confirmation.getByRole("button", { name: "Записаться ещё" })).toBeVisible();
    await expect(
      confirmation.getByRole("link", { name: `Позвонить: ${PHONE_LABEL}` }),
    ).toHaveAttribute("href", PHONE_HREF);

    expect(submitted).toHaveLength(1);
    expect(submitted[0]).toMatchObject({
      service_id: 101,
      patient_name: "Иванов Иван Иванович",
      patient_phone: "+79000000000",
      patient_type: "adult",
      is_first_visit: true,
      start_at: SLOTS[0],
      consents: { pd: true, reminders: false, telegram: false },
    });
    expect(submitted[0]).not.toHaveProperty("patient_birth_date");
    expect(submitted[0]).not.toHaveProperty("guardian_name");
  });

  test("requires birth date and guardian for a child and rejects under one month", async ({
    page,
  }) => {
    await mockServices(page);
    await mockSlots(page);

    const submitted: SubmittedPayload[] = [];
    await page.route("**/api/public/appointments", async (route) => {
      submitted.push(route.request().postDataJSON() as SubmittedPayload);
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify(CHILD_APPOINTMENT),
      });
    });

    await page.goto("/zapis");
    await page.getByRole("button", { name: "Ребёнок" }).click();
    await page.getByRole("button", { name: "10:00", exact: true }).click();
    await page.getByLabel("ФИО ребёнка").fill("Петров Пётр Петрович");
    await page.locator("#booking-phone").fill("+7 900 111-22-33");

    const submit = page.getByRole("button", { name: "Записаться на приём" });
    await expect(submit).toBeDisabled();

    await page.getByLabel("Дата рождения ребёнка").fill(isoDaysAgo(5));
    await expect(
      page.getByText("Онлайн-запись для детей — с 1 месяца. Проверьте дату рождения."),
    ).toBeVisible();
    await expect(page.getByLabel("Дата рождения ребёнка")).toHaveAttribute(
      "aria-describedby",
      "booking-birth-date-error",
    );
    await expect(submit).toBeDisabled();

    await page.getByLabel("Дата рождения ребёнка").fill("2020-05-05");
    await page.getByLabel("ФИО законного представителя").fill("Петрова Анна Сергеевна");
    await page.getByLabel("Даю согласие на обработку персональных данных").check();
    await expect(submit).toBeEnabled();
    await submit.click();

    const confirmation = page.getByTestId("booking-confirmation");
    await expect(confirmation.getByRole("heading", { name: "Вы записаны" })).toBeVisible();
    await expect(
      confirmation.getByText("Первичная консультация врача-оториноларинголога (детская)"),
    ).toBeVisible();
    await expect(confirmation.getByText(/1\s*200\s*₽/)).toBeVisible();

    expect(submitted).toHaveLength(1);
    expect(submitted[0]).toMatchObject({
      service_id: 102,
      patient_type: "child",
      patient_birth_date: "2020-05-05",
      guardian_name: "Петрова Анна Сергеевна",
      patient_phone: "+79001112233",
      is_first_visit: true,
    });
  });

  test("cannot submit without the personal data consent", async ({ page }) => {
    await mockServices(page);
    await mockSlots(page);

    await page.goto("/zapis");
    await fillAdult(page, { consent: false });

    const submit = page.getByRole("button", { name: "Записаться на приём" });
    await expect(submit).toBeDisabled();

    await page.getByLabel("Даю согласие на обработку персональных данных").check();
    await expect(submit).toBeEnabled();
  });

  test("shows a conflict on 409, refreshes slots and allows another time", async ({ page }) => {
    await mockServices(page);
    let slotsRequests = 0;
    const slotRequests: SlotRequest[] = [];
    await mockSlots(page, {
      onRequest: (request) => {
        slotsRequests += 1;
        slotRequests.push(request);
      },
    });

    let attempts = 0;
    const submitted: SubmittedPayload[] = [];
    await page.route("**/api/public/appointments", async (route) => {
      attempts += 1;
      if (attempts === 1) {
        await route.fulfill({
          status: 409,
          contentType: "application/json",
          body: JSON.stringify({ detail: "Slot is already booked" }),
        });
        return;
      }
      submitted.push(route.request().postDataJSON() as SubmittedPayload);
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify(ADULT_APPOINTMENT),
      });
    });

    await page.goto("/zapis");
    await fillAdult(page);

    const requestsBeforeConflict = slotsRequests;
    await page.getByRole("button", { name: "Записаться на приём" }).click();

    const alert = page.locator('[role="alert"]').filter({ hasText: "Это время уже заняли" });
    await expect(alert).toContainText("Это время уже заняли");
    await expect.poll(() => slotsRequests).toBeGreaterThan(requestsBeforeConflict);
    await expect(page.getByRole("button", { name: "10:30", exact: true })).toBeVisible();

    await page.getByRole("button", { name: "10:30", exact: true }).click();
    await page.getByRole("button", { name: "Записаться на приём" }).click();

    await expect(page.getByTestId("booking-confirmation")).toBeVisible();
    expect(attempts).toBe(2);
    expect(submitted).toHaveLength(1);
    expect(submitted[0]).toMatchObject({
      service_id: 101,
      start_at: SLOTS[1],
      patient_type: "adult",
    });
    expect(slotRequests.length).toBeGreaterThanOrEqual(2);
    for (const request of slotRequests) {
      expect(request).toEqual({ date: SLOT_DATE, serviceId: 101 });
    }
  });

  test("validates child age at the selected appointment date, not today", async ({ page }) => {
    await mockServices(page);
    await mockSlots(page);

    const futureDay = buildDays(TODAY)[10]?.iso;
    expect(futureDay).toBeTruthy();

    await page.goto("/zapis");
    await expect(page.getByRole("button", { name: "10:00", exact: true })).toBeVisible();
    await page.unroute("**/api/public/slots*");
    await mockSlots(page, { expectedDate: futureDay });
    await page.locator(`[data-day="${futureDay}"]`).click();

    await page.getByRole("button", { name: "Ребёнок" }).click();
    await page.getByRole("button", { name: "10:00", exact: true }).click();
    await page.getByLabel("ФИО ребёнка").fill("Петров Пётр Петрович");
    await page.locator("#booking-phone").fill("+7 900 111-22-33");
    await page.getByLabel("ФИО законного представителя").fill("Петрова Анна Сергеевна");
    await expect(page.getByLabel("ФИО законного представителя")).toHaveAttribute(
      "maxlength",
      "200",
    );
    await page.getByLabel("Даю согласие на обработку персональных данных").check();

    const submit = page.getByRole("button", { name: "Записаться на приём" });
    const birthDate = page.getByLabel("Дата рождения ребёнка");
    const error = page.getByText(
      "Онлайн-запись для детей — с 1 месяца. Проверьте дату рождения.",
    );

    const exactlyOneMonth = shiftMonth(futureDay, -1);
    const tooYoung = addDays(exactlyOneMonth, 1);
    expect(exactlyOneMonth > shiftMonth(TODAY, -1)).toBe(true);

    await birthDate.fill(tooYoung);
    await expect(error).toBeVisible();
    await expect(submit).toBeDisabled();

    await birthDate.fill(exactlyOneMonth);
    await expect(error).toHaveCount(0);
    await expect(submit).toBeEnabled();
  });

  test("uses the API detail on 422, distinguishes slot conflicts and refreshes slots", async ({
    page,
  }) => {
    await mockServices(page);
    let slotsRequests = 0;
    await mockSlots(page, {
      onRequest: () => {
        slotsRequests += 1;
      },
    });

    let attempts = 0;
    await page.route("**/api/public/appointments", async (route) => {
      attempts += 1;
      if (attempts === 1) {
        await route.fulfill({
          status: 422,
          contentType: "application/json",
          body: JSON.stringify({ detail: "Slot is not available" }),
        });
        return;
      }
      await route.fulfill({
        status: 422,
        contentType: "application/json",
        body: JSON.stringify({ detail: "Guardian name is invalid" }),
      });
    });

    await page.goto("/zapis");
    await fillAdult(page);

    const beforeFirst = slotsRequests;
    await page.getByRole("button", { name: "Записаться на приём" }).click();

    const conflict = page.locator('[role="alert"]').filter({ hasText: "Это время уже заняли" });
    await expect(conflict).toBeVisible();
    await expect(conflict).not.toContainText("Slot is not available");
    await expect.poll(() => slotsRequests).toBeGreaterThan(beforeFirst);
    await expect(page.getByRole("button", { name: "10:30", exact: true })).toBeVisible();

    await page.getByRole("button", { name: "10:30", exact: true }).click();
    const beforeSecond = slotsRequests;
    await page.getByRole("button", { name: "Записаться на приём" }).click();

    const validation = page
      .locator('[role="alert"]')
      .filter({ hasText: "Guardian name is invalid" });
    await expect(validation).toBeVisible();
    await expect(validation).toContainText(
      "Не удалось создать запись. Проверьте данные и выберите другое время.",
    );
    await expect.poll(() => slotsRequests).toBeGreaterThan(beforeSecond);
    expect(attempts).toBe(2);
  });

  test("shows a session-expired message when the gate redirects the booking POST", async ({
    page,
  }) => {
    await mockServices(page);
    await mockSlots(page);

    await page.route("**/api/public/appointments", (route) =>
      route.fulfill({
        status: 307,
        headers: { location: "/gate" },
      }),
    );

    await page.goto("/zapis");
    await fillAdult(page);
    await page.getByRole("button", { name: "Записаться на приём" }).click();

    const alert = page
      .locator('[role="alert"]')
      .filter({ hasText: "Сессия истекла — войдите снова" });
    await expect(alert).toBeVisible();
    await expect(alert.getByRole("link", { name: "Войти" })).toHaveAttribute("href", "/gate");
  });

  test("shows a session-expired card when the services request is redirected to the gate", async ({
    page,
  }) => {
    await page.route("**/api/public/services", (route) =>
      route.fulfill({
        status: 307,
        headers: { location: "/gate" },
      }),
    );

    await page.goto("/zapis");

    const card = page.getByTestId("booking-session-expired");
    await expect(card).toBeVisible();
    await expect(card).toContainText("Сессия истекла — войдите снова");
    await expect(card.getByRole("link", { name: "Войти" })).toHaveAttribute("href", "/gate");
  });

  test("shows the phone fallback when the API is unavailable", async ({ page }) => {
    await mockServices(page);
    await mockSlots(page);

    await page.route("**/api/public/appointments", (route) =>
      route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: "Онлайн-запись временно недоступна" }),
      }),
    );

    await page.goto("/zapis");
    await fillAdult(page);
    await page.getByRole("button", { name: "Записаться на приём" }).click();

    const alert = page.locator('[role="alert"]').filter({ hasText: "Онлайн-запись временно недоступна" });
    await expect(alert).toContainText("Онлайн-запись временно недоступна");
    await expect(alert.getByRole("link", { name: PHONE_LABEL })).toHaveAttribute(
      "href",
      PHONE_HREF,
    );
  });

  test("shows unavailable slots disabled with reasons and keeps the cutoff boundary usable", async ({
    page,
  }) => {
    await mockServices(page);
    await mockSlots(page, {
      response: (date) => ({
        slots: [`${date}T10:30:00+03:00`, `${date}T15:00:00+03:00`],
        all_slots: [
          { start_at: `${date}T09:30:00+03:00`, available: false, reason: "past" },
          { start_at: `${date}T10:00:00+03:00`, available: false, reason: "booked" },
          { start_at: `${date}T10:30:00+03:00`, available: true, reason: null },
          { start_at: `${date}T11:00:00+03:00`, available: false, reason: "lunch" },
          { start_at: `${date}T13:00:00+03:00`, available: false, reason: "cutoff" },
          { start_at: `${date}T14:50:00+03:00`, available: false, reason: "cutoff" },
          { start_at: `${date}T15:00:00+03:00`, available: true, reason: null },
          { start_at: `${date}T16:00:00+03:00`, available: false, reason: "horizon" },
          { start_at: `${date}T16:10:00+03:00`, available: false, reason: "exception" },
        ],
        day_closed: false,
      }),
    });

    await page.goto("/zapis");

    const expectedDisabled: [string, string][] = [
      ["09:30 — Время прошло", "Время прошло"],
      ["10:00 — Занято", "Занято"],
      ["11:00 — Обед", "Обед"],
      ["13:00 — Нельзя записаться менее чем за 2 часа", "Нельзя записаться менее чем за 2 часа"],
      ["14:50 — Нельзя записаться менее чем за 2 часа", "Нельзя записаться менее чем за 2 часа"],
      ["16:00 — Далеко от текущей даты", "Далеко от текущей даты"],
      ["16:10 — Недоступно", "Недоступно"],
    ];

    for (const [name, title] of expectedDisabled) {
      const button = page.getByRole("button", { name });
      await expect(button).toBeDisabled();
      await expect(button).toHaveAttribute("aria-disabled", "true");
      await expect(button).toHaveAttribute("title", title);
      await expect(button).toHaveClass(/line-through/);
    }

    const booked = page.getByRole("button", { name: "10:00 — Занято" });
    await booked.dispatchEvent("click");
    const enabledSlot = page.getByRole("button", { name: "15:00", exact: true });
    await expect(enabledSlot).toBeEnabled();
    await expect(enabledSlot).toHaveAttribute("aria-pressed", "false");

    await page.getByLabel("ФИО пациента").fill("Иванов Иван Иванович");
    await page.locator("#booking-phone").fill("8 (900) 000-00-00");
    await page.getByLabel("Даю согласие на обработку персональных данных").check();
    const submit = page.getByRole("button", { name: "Записаться на приём" });
    await expect(submit).toBeDisabled();

    await enabledSlot.click();
    await expect(enabledSlot).toHaveAttribute("aria-pressed", "true");
    await expect(submit).toBeEnabled();
  });

  test("shows the closed-day block instead of slots", async ({ page }) => {
    await mockServices(page);
    await mockSlots(page, {
      response: () => ({ slots: [], all_slots: [], day_closed: true }),
    });

    await page.goto("/zapis");

    await expect(
      page.getByText("Кабинет не работает в этот день", { exact: true }),
    ).toBeVisible();
    await expect(page.getByText(/Нет свободного времени на этот день/)).toHaveCount(0);
    await expect(page.getByText("Время указано по Москве.")).toHaveCount(0);
  });

  test("keeps the empty-day message when an open day has no slots", async ({ page }) => {
    await mockServices(page);
    await mockSlots(page, {
      response: () => ({ slots: [], all_slots: [], day_closed: false }),
    });

    await page.goto("/zapis");

    await expect(page.getByText(/Нет свободного времени на этот день/)).toBeVisible();
    await expect(
      page.getByText("Кабинет не работает в этот день", { exact: true }),
    ).toHaveCount(0);
  });

  test("clears the selected time when a slot becomes unavailable after a conflict reload", async ({
    page,
  }) => {
    await mockServices(page);
    let slotBecameBooked = false;
    await mockSlots(page, {
      response: (date) =>
        slotBecameBooked
          ? {
              slots: [`${date}T10:30:00+03:00`],
              all_slots: [
                { start_at: `${date}T10:00:00+03:00`, available: false, reason: "booked" },
                { start_at: `${date}T10:30:00+03:00`, available: true, reason: null },
              ],
              day_closed: false,
            }
          : {
              slots: [`${date}T10:00:00+03:00`],
              all_slots: [
                { start_at: `${date}T10:00:00+03:00`, available: true, reason: null },
              ],
              day_closed: false,
            },
    });
    await page.route("**/api/public/appointments", (route) => {
      slotBecameBooked = true;
      return route.fulfill({
        status: 409,
        contentType: "application/json",
        body: JSON.stringify({ detail: "Slot is already booked" }),
      });
    });

    await page.goto("/zapis");
    await fillAdult(page);
    const submit = page.getByRole("button", { name: "Записаться на приём" });
    await expect(submit).toBeEnabled();
    await submit.click();

    await expect(
      page.locator('[role="alert"]').filter({ hasText: "Это время уже заняли" }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "10:00 — Занято" })).toBeDisabled();
    await expect(page.getByRole("button", { name: "10:30", exact: true })).toBeEnabled();
    await expect(submit).toBeDisabled();
  });

  test("connects Telegram with consent and phone, shows the deep link and submits the consent", async ({
    page,
  }) => {
    await mockServices(page);
    await mockSlots(page);

    const linkRequests: Record<string, unknown>[] = [];
    await page.route("**/api/public/telegram/link", async (route) => {
      linkRequests.push(route.request().postDataJSON() as Record<string, unknown>);
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          deep_link: "https://t.me/doctorlorPZ_bot?start=abc123",
          expires_at: "2026-12-16T12:30:00+03:00",
        }),
      });
    });

    const submitted: SubmittedPayload[] = [];
    await page.route("**/api/public/appointments", async (route) => {
      submitted.push(route.request().postDataJSON() as SubmittedPayload);
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify(ADULT_APPOINTMENT),
      });
    });

    await page.goto("/zapis");

    const consent = page.getByLabel(
      "Согласен получать подтверждение и напоминания о записи в Telegram",
    );
    const linkButton = page.getByRole("button", { name: "Подключить Telegram" });
    await expect(consent).not.toBeChecked();
    await expect(linkButton).toBeDisabled();

    await consent.check();
    await expect(linkButton).toBeDisabled();
    await page.locator("#booking-phone").fill("8 (900) 000-00-00");
    await expect(linkButton).toBeEnabled();

    await linkButton.click();
    await expect.poll(() => linkRequests).toEqual([
      { phone: "+79000000000", consent: true },
    ]);

    const deepLink = page.getByRole("link", { name: "Открыть бота и нажать Start" });
    await expect(deepLink).toHaveAttribute(
      "href",
      "https://t.me/doctorlorPZ_bot?start=abc123",
    );
    await expect(deepLink).toHaveAttribute("target", "_blank");
    await expect(deepLink).toHaveAttribute("rel", "noopener noreferrer");

    await page.locator("#booking-phone").fill("8 (900) 000-00-01");
    await expect(deepLink).toHaveCount(0);
    await page.locator("#booking-phone").fill("8 (900) 000-00-00");

    await page.getByLabel("ФИО пациента").fill("Иванов Иван Иванович");
    await page.getByRole("button", { name: "10:00", exact: true }).click();
    await page.getByLabel("Даю согласие на обработку персональных данных").check();
    await page.getByRole("button", { name: "Записаться на приём" }).click();

    await expect(page.getByTestId("booking-confirmation")).toBeVisible();
    expect(submitted).toHaveLength(1);
    expect(submitted[0].consents).toEqual({
      pd: true,
      reminders: false,
      telegram: true,
    });

    await page.getByRole("button", { name: "Записаться ещё" }).click();
    await expect(
      page.getByLabel("Согласен получать подтверждение и напоминания о записи в Telegram"),
    ).not.toBeChecked();
    await expect(
      page.getByRole("link", { name: "Открыть бота и нажать Start" }),
    ).toHaveCount(0);
  });

  test("clears the Telegram deep link when consent is unchecked", async ({ page }) => {
    await mockServices(page);
    await mockSlots(page);
    await page.route("**/api/public/telegram/link", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          deep_link: "https://t.me/doctorlorPZ_bot?start=abc123",
          expires_at: "2026-12-16T12:30:00+03:00",
        }),
      }),
    );

    await page.goto("/zapis");
    const consent = page.getByLabel(
      "Согласен получать подтверждение и напоминания о записи в Telegram",
    );
    await page.locator("#booking-phone").fill("8 (900) 000-00-00");
    await consent.check();
    await page.getByRole("button", { name: "Подключить Telegram" }).click();

    const deepLink = page.getByRole("link", { name: "Открыть бота и нажать Start" });
    await expect(deepLink).toBeVisible();

    await consent.uncheck();
    await expect(deepLink).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Подключить Telegram" })).toBeDisabled();

    await consent.check();
    await expect(page.getByRole("link", { name: "Открыть бота и нажать Start" })).toHaveCount(0);
  });

  test("ignores a Telegram link response after consent is unchecked while loading", async ({
    page,
  }) => {
    await mockServices(page);
    await mockSlots(page);

    let releaseRoute: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      releaseRoute = resolve;
    });
    let started = false;
    let fulfilled = false;
    await page.route("**/api/public/telegram/link", async (route) => {
      started = true;
      await gate;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          deep_link: "https://t.me/doctorlorPZ_bot?start=inflight",
          expires_at: "2026-12-16T12:30:00+03:00",
        }),
      });
      fulfilled = true;
    });

    await page.goto("/zapis");
    const consent = page.getByLabel(
      "Согласен получать подтверждение и напоминания о записи в Telegram",
    );
    await page.locator("#booking-phone").fill("8 (900) 000-00-00");
    await consent.check();

    const responsePromise = page.waitForResponse((response) =>
      response.url().includes("/api/public/telegram/link"),
    );
    await page.getByRole("button", { name: "Подключить Telegram" }).click();
    await expect(page.getByRole("button", { name: "Подключаем…" })).toBeDisabled();
    await expect.poll(() => started).toBe(true);

    await consent.uncheck();
    await expect(page.getByRole("button", { name: "Подключить Telegram" })).toBeDisabled();
    releaseRoute?.();
    await responsePromise;
    await expect.poll(() => fulfilled).toBe(true);
    await page.waitForTimeout(100);

    await expect(
      page.getByRole("link", { name: "Открыть бота и нажать Start" }),
    ).toHaveCount(0);
    await consent.check();
    await expect(
      page.getByRole("link", { name: "Открыть бота и нажать Start" }),
    ).toHaveCount(0);
  });

  test("shows a Telegram link error without blocking booking", async ({ page }) => {
    await mockServices(page);
    await mockSlots(page);

    await page.route("**/api/public/telegram/link", (route) =>
      route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: "Telegram unavailable" }),
      }),
    );

    const submitted: SubmittedPayload[] = [];
    await page.route("**/api/public/appointments", async (route) => {
      submitted.push(route.request().postDataJSON() as SubmittedPayload);
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify(ADULT_APPOINTMENT),
      });
    });

    await page.goto("/zapis");
    await page.locator("#booking-phone").fill("+7 900 000-00-00");
    await page
      .getByLabel("Согласен получать подтверждение и напоминания о записи в Telegram")
      .check();
    await page.getByRole("button", { name: "Подключить Telegram" }).click();

    await expect(
      page.locator('[role="alert"]').filter({ hasText: "Не удалось подключить Telegram" }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Открыть бота и нажать Start" }),
    ).toHaveCount(0);

    await page.getByLabel("ФИО пациента").fill("Иванов Иван Иванович");
    await page.getByRole("button", { name: "10:00", exact: true }).click();
    await page.getByLabel("Даю согласие на обработку персональных данных").check();
    await page.getByRole("button", { name: "Записаться на приём" }).click();

    await expect(page.getByTestId("booking-confirmation")).toBeVisible();
    expect(submitted).toHaveLength(1);
    expect(submitted[0].consents).toEqual({
      pd: true,
      reminders: false,
      telegram: true,
    });
  });
});
