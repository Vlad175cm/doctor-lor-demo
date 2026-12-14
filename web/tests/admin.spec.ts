import { test, expect, type Page } from "@playwright/test";
import {
  ADMIN_ENTRY_PATH,
  ADMIN_LOGIN_PATH,
  OWNER_TOKEN,
  adminUrl,
  fulfillJson,
  login,
  makeAdminToken,
  preparePanel,
} from "./helpers";

const ADMIN_PASSWORD = "test-admin-pass";

const DASHBOARD = {
  today: 3,
  week: 12,
  upcoming: 5,
  cancelled: 1,
  by_status: { confirmed: 10, cancelled: 1, completed: 2, no_show: 0 },
};

function serviceFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: 1,
    category_id: 1,
    category_name: "Консультации",
    slug: "consultation-adult-primary",
    code: "B01.028.001",
    name: "Первичная консультация",
    price: 1500,
    duration_min: 30,
    is_bookable_online: true,
    is_active: true,
    seed_managed: true,
    sort_order: 0,
    ...overrides,
  };
}

function userFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: 1,
    username: "lyzlov",
    role: "owner",
    is_active: true,
    ...overrides,
  };
}

function appointmentFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: 1,
    public_id: "11111111-1111-4111-8111-111111111111",
    service_id: 7,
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
    start_at: "2026-12-20T10:00:00+03:00",
    end_at: "2026-12-20T10:30:00+03:00",
    price: 1500,
    duration_min: 30,
    created_at: "2026-12-01T09:00:00+03:00",
    updated_at: "2026-12-01T09:00:00+03:00",
    ...overrides,
  };
}

async function mockDashboard(page: Page) {
  await page.route("**/api/admin/dashboard", (route) => fulfillJson(route, 200, DASHBOARD));
}

test.describe("admin panel", () => {
  test("blocks /admin and serves the login form only from the secret entry", async ({
    page,
    request,
  }) => {
    const direct = await request.get("/admin", { maxRedirects: 0 });
    expect(direct.status()).toBe(404);

    const directLogin = await request.get("/admin/login", { maxRedirects: 0 });
    expect(directLogin.status()).toBe(404);

    await login(page);
    await page.goto(ADMIN_ENTRY_PATH);

    await expect(page).toHaveURL((url) => url.pathname === ADMIN_LOGIN_PATH);
    await expect(page.getByRole("heading", { name: "Админ-панель" })).toBeVisible();
    await expect(page.getByLabel("Логин")).toHaveValue("lyzlov");
    await expect(page.locator('meta[name="robots"]').first()).toHaveAttribute(
      "content",
      /noindex/,
    );
  });

  test("rejects a forged admin rewrite header and accepts the secret rewrite", async ({
    page,
    request,
  }) => {
    const forged = await request.get("/admin", {
      maxRedirects: 0,
      headers: { "x-admin-entry-rewrite": "f".repeat(43) },
    });
    expect(forged.status()).toBe(404);

    const forgedLogin = await request.get("/admin/login", {
      maxRedirects: 0,
      headers: { "x-admin-entry-rewrite": "0".repeat(43) },
    });
    expect(forgedLogin.status()).toBe(404);

    await preparePanel(page);
    await mockDashboard(page);
    await page.goto(ADMIN_ENTRY_PATH);
    await expect(page.getByRole("heading", { name: "Обзор" })).toBeVisible();
  });

  test("keeps direct /admin paths at 404 even with gate and admin sessions", async ({ page }) => {
    await preparePanel(page);

    const direct = await page.request.get("/admin", { maxRedirects: 0 });
    expect(direct.status()).toBe(404);

    const directLogin = await page.request.get("/admin/login", { maxRedirects: 0 });
    expect(directLogin.status()).toBe(404);
  });

  test("rewrites the secret entry to /admin and preserves the query", async ({ page }) => {
    await preparePanel(page);
    await page.route(/\/api\/admin\/appointments(\?.*)?$/, (route) => fulfillJson(route, 200, []));

    await page.goto(`${ADMIN_ENTRY_PATH}/appointments?date=2026-12-15`);

    await expect(page).toHaveURL(
      (url) =>
        url.pathname === `${ADMIN_ENTRY_PATH}/appointments` &&
        url.search === "?date=2026-12-15",
    );
    await expect(page.locator("#appointments-from")).toHaveValue("2026-12-15");
  });

  test("rejects a wrong password and signs in with the correct one", async ({ page, context }) => {
    await login(page);
    await page.route("**/api/admin/login", async (route) => {
      const payload = route.request().postDataJSON() as { password?: string };
      if (payload.password !== ADMIN_PASSWORD) {
        await fulfillJson(route, 401, { error: "Неверный логин или пароль" });
        return;
      }
      await route.fulfill({
        status: 200,
        headers: {
          "content-type": "application/json",
          "set-cookie": `admin_token=${OWNER_TOKEN}; Path=/; HttpOnly; SameSite=Lax; Max-Age=28800`,
        },
        body: JSON.stringify({
          user: { id: 1, username: "lyzlov", role: "owner", is_active: true },
        }),
      });
    });
    await page.route("**/api/admin/me", (route) =>
      fulfillJson(route, 200, { id: 1, username: "lyzlov", role: "owner", is_active: true }),
    );
    await mockDashboard(page);

    await page.goto(ADMIN_LOGIN_PATH);
    await page.waitForLoadState("networkidle");
    await expect(async () => {
      await page.getByLabel("Пароль").fill("wrong-password");
      await page.getByRole("button", { name: "Войти" }).click();
      await expect(page.locator("#admin-login-error")).toHaveText("Неверный логин или пароль");
    }).toPass({ timeout: 20_000 });
    await expect(page).toHaveURL((url) => url.pathname === ADMIN_LOGIN_PATH);

    await page.getByLabel("Пароль").fill(ADMIN_PASSWORD);
    await page.getByRole("button", { name: "Войти" }).click();
    await page.waitForURL((url) => url.pathname === ADMIN_ENTRY_PATH);
    await expect(page.getByRole("heading", { name: "Обзор" })).toBeVisible();

    const cookies = await context.cookies();
    const session = cookies.find((cookie) => cookie.name === "admin_token");
    expect(session).toBeTruthy();
    expect(session?.httpOnly).toBe(true);
    expect(session?.sameSite).toBe("Lax");
  });

  test("shows the login form for a revoked token instead of redirecting in a loop", async ({
    page,
    context,
  }) => {
    await login(page);
    await context.addCookies([
      {
        name: "admin_token",
        value: makeAdminToken("owner", "revoked-signature"),
        domain: "localhost",
        path: "/",
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);

    await page.goto(ADMIN_ENTRY_PATH);

    await expect(page).toHaveURL((url) => url.pathname === ADMIN_LOGIN_PATH);
    await expect(page.getByRole("heading", { name: "Админ-панель" })).toBeVisible();
    await expect(page.getByLabel("Пароль")).toBeVisible();
    await expect(page.getByRole("button", { name: "Войти" })).toBeVisible();
  });

  test("renders dashboard counters", async ({ page }) => {
    await preparePanel(page);
    await mockDashboard(page);

    await page.goto(ADMIN_ENTRY_PATH);

    await expect(page.getByRole("heading", { name: "Обзор" })).toBeVisible();
    await expect(page.getByTestId("dashboard-card-today")).toContainText("3");
    await expect(page.getByTestId("dashboard-card-week")).toContainText("12");
    await expect(page.getByTestId("dashboard-card-upcoming")).toContainText("5");
    await expect(page.getByTestId("dashboard-card-cancelled")).toContainText("1");
    await expect(page.getByText("Подтверждены")).toBeVisible();
  });

  test("calendar shows appointments, free windows and the block button", async ({ page }) => {
    await preparePanel(page);
    await page.route("**/api/admin/schedule/template", (route) =>
      fulfillJson(
        route,
        200,
        Array.from({ length: 7 }, (_, weekday) => ({
          id: weekday + 1,
          weekday,
          start_time: "10:00:00",
          end_time: weekday === 5 ? "16:00:00" : "19:00:00",
          lunch_start: "13:00:00",
          lunch_end: "13:15:00",
          is_active: true,
        })),
      ),
    );
    await page.route(/\/api\/admin\/schedule\/exceptions(\?.*)?$/, (route) =>
      fulfillJson(route, 200, []),
    );
    await page.route(/\/api\/admin\/appointments(\?.*)?$/, async (route) => {
      const url = new URL(route.request().url());
      const date = url.searchParams.get("date_from") ?? "2026-12-15";
      await fulfillJson(route, 200, [
        appointmentFixture({
          service_id: 1,
          start_at: `${date}T10:00:00+03:00`,
          end_at: `${date}T10:30:00+03:00`,
        }),
      ]);
    });

    await page.goto(adminUrl("/calendar"));

    await expect(page.getByRole("heading", { name: "Календарь" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Заблокировать время" })).toBeVisible();
    await expect(page.getByText("Иванов Иван Иванович")).toBeVisible();
    await expect(page.getByText("Первичная консультация")).toBeVisible();
    await expect(page.getByTestId("free-slot").first()).toBeVisible();
  });

  test("creates an appointment with a real POST and reloads the list", async ({ page }) => {
    await preparePanel(page);
    const created = appointmentFixture({
      id: 42,
      service_id: 7,
      patient_name: "Петров Пётр Петрович",
      patient_phone: "+79001234567",
      source: "admin",
    });
    const posts: Record<string, unknown>[] = [];
    let listLoads = 0;

    await page.route("**/api/admin/services", (route) =>
      fulfillJson(route, 200, [serviceFixture({ id: 7 })]),
    );
    await page.route(/\/api\/admin\/appointments(\?.*)?$/, async (route) => {
      if (route.request().method() === "POST") {
        posts.push(route.request().postDataJSON() as Record<string, unknown>);
        await fulfillJson(route, 201, created);
        return;
      }
      listLoads += 1;
      await fulfillJson(route, 200, posts.length > 0 ? [created] : []);
    });

    await page.goto(adminUrl("/appointments"));
    await page.getByText("Добавить запись вручную").click();
    await page.getByLabel("ФИО пациента").fill("Петров Пётр Петрович");
    await page.getByLabel("Телефон").fill("+79001234567");
    await page.getByLabel("Дата", { exact: true }).fill("2026-12-20");
    await page.getByLabel("Время").fill("10:00");
    await page.getByRole("button", { name: "Создать запись" }).click();

    await expect(page.locator(".admin-success")).toHaveText("Запись создана.");
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({
      service_id: 7,
      patient_name: "Петров Пётр Петрович",
      patient_phone: "+79001234567",
      patient_type: "adult",
      is_first_visit: true,
      start_at: "2026-12-20T10:00:00+03:00",
    });
    await expect.poll(() => listLoads).toBeGreaterThan(1);
    await expect(page.getByText("Петров Пётр Петрович")).toBeVisible();
  });

  test("blocks a schedule interval with a real POST and reloads exceptions", async ({ page }) => {
    await preparePanel(page);
    const exceptions: Record<string, unknown>[] = [];
    const posts: Record<string, unknown>[] = [];
    let exceptionLoads = 0;

    await page.route("**/api/admin/schedule/template", (route) =>
      fulfillJson(
        route,
        200,
        Array.from({ length: 7 }, (_, weekday) => ({
          id: weekday + 1,
          weekday,
          start_time: "10:00:00",
          end_time: "19:00:00",
          lunch_start: "13:00:00",
          lunch_end: "13:15:00",
          is_active: true,
        })),
      ),
    );
    await page.route(/\/api\/admin\/appointments(\?.*)?$/, (route) =>
      fulfillJson(route, 200, []),
    );
    await page.route(/\/api\/admin\/schedule\/exceptions(\?.*)?$/, async (route) => {
      if (route.request().method() === "POST") {
        const body = route.request().postDataJSON() as Record<string, unknown>;
        posts.push(body);
        const createdException = { id: 5, ...body };
        exceptions.push(createdException);
        await fulfillJson(route, 201, createdException);
        return;
      }
      exceptionLoads += 1;
      await fulfillJson(route, 200, exceptions);
    });

    await page.goto(adminUrl("/calendar"));
    await expect(page.getByRole("heading", { name: "Календарь" })).toBeVisible();
    await page.locator("#calendar-date").fill("2026-12-21");
    await expect(page.locator("#calendar-date")).toHaveValue("2026-12-21");
    await page.getByRole("button", { name: "Заблокировать время" }).click();
    await page.locator("#block-reason").fill("Обучение");
    await page.getByRole("button", { name: "Заблокировать", exact: true }).click();

    await expect(page.locator(".admin-success")).toHaveText("Время заблокировано.");
    expect(posts).toHaveLength(1);
    expect(posts[0]).toEqual({
      date: "2026-12-21",
      start_time: "10:00:00",
      end_time: "12:00:00",
      is_closed: false,
      reason: "Обучение",
    });
    await expect.poll(() => exceptionLoads).toBeGreaterThan(1);
    await expect(page.getByText("10:00–12:00 · Обучение")).toBeVisible();
  });

  test("schedule time fields are 24-hour text inputs and saving sends HH:MM values", async ({
    page,
  }) => {
    await preparePanel(page);
    const templateRows = Array.from({ length: 7 }, (_, weekday) => ({
      id: weekday + 1,
      weekday,
      start_time: "10:00:00",
      end_time: weekday === 5 ? "16:00:00" : "19:00:00",
      lunch_start: "13:00:00",
      lunch_end: "13:15:00",
      is_active: true,
    }));
    const templatePuts: Record<string, unknown>[] = [];

    await page.route("**/api/admin/schedule/template", async (route) => {
      if (route.request().method() === "PUT") {
        templatePuts.push(...(route.request().postDataJSON() as Record<string, unknown>[]));
        await fulfillJson(route, 200, templateRows);
        return;
      }
      await fulfillJson(route, 200, templateRows);
    });
    await page.route(/\/api\/admin\/schedule\/exceptions(\?.*)?$/, (route) =>
      fulfillJson(route, 200, []),
    );

    await page.goto(adminUrl("/schedule"));
    await expect(page.getByRole("heading", { name: "Расписание" })).toBeVisible();

    const timeInputs = page.locator('input[placeholder="ЧЧ:ММ"]');
    await expect(timeInputs).toHaveCount(26);
    const inputTypes = await timeInputs.evaluateAll((inputs) =>
      inputs.map((input) => input.getAttribute("type")),
    );
    expect(inputTypes.every((type) => type === "text")).toBe(true);
    await expect(page.locator('input[type="time"]')).toHaveCount(0);

    const mondayStart = page.getByLabel("пн: начало");
    await expect(mondayStart).toHaveAttribute("type", "text");
    await expect(mondayStart).toHaveAttribute("placeholder", "ЧЧ:ММ");
    await expect(mondayStart).toHaveAttribute("inputmode", "numeric");
    await expect(mondayStart).toHaveAttribute("autocomplete", "off");
    await expect(mondayStart).toHaveAttribute("maxlength", "5");
    await expect(mondayStart).toHaveAttribute("pattern", "^([01]\\d|2[0-3]):[0-5]\\d$");

    await expect(page.locator("body")).not.toContainText(/\b(AM|PM)\b/);

    await mondayStart.fill("9:00");
    await mondayStart.blur();
    await expect(mondayStart).toHaveValue("09:00");
    await mondayStart.fill("1000");
    await expect(mondayStart).toHaveValue("10:00");

    await page.getByRole("button", { name: "Сохранить шаблон" }).click();

    await expect(page.locator(".admin-success")).toHaveText("Шаблон расписания сохранён.");
    expect(templatePuts).toHaveLength(6);
    expect(templatePuts[0]).toEqual({
      weekday: 0,
      start_time: "10:00:00",
      end_time: "19:00:00",
      lunch_start: "13:00:00",
      lunch_end: "13:15:00",
      is_active: true,
    });
    expect(templatePuts[5]).toMatchObject({
      weekday: 5,
      start_time: "10:00:00",
      end_time: "16:00:00",
    });
    await expect(page.locator("body")).not.toContainText(/\b(AM|PM)\b/);
  });

  test("services list renders 32 rows and saves an inline price change", async ({ page }) => {
    const services = Array.from({ length: 32 }, (_, index) =>
      serviceFixture({
        id: index + 1,
        category_id: index < 4 ? 1 : index < 8 ? 2 : 3,
        category_name: index < 4 ? "Консультации" : index < 8 ? "Диагностика" : "Процедуры",
        slug: `service-${index + 1}`,
        code: `CODE${index + 1}`,
        name: `Услуга ${index + 1}`,
        price: 1000 + index,
      }),
    );
    let patched = false;

    await preparePanel(page);
    await page.route(/\/api\/admin\/services(\/[0-9]+)?(\?.*)?$/, async (route) => {
      if (route.request().method() === "PATCH") {
        patched = true;
        const match = route.request().url().match(/services\/(\d+)/);
        const id = match ? Number(match[1]) : 1;
        const patch = route.request().postDataJSON() as Record<string, unknown>;
        const index = services.findIndex((item) => item.id === id);
        services[index] = { ...services[index], ...patch };
        await fulfillJson(route, 200, services[index]);
        return;
      }
      await fulfillJson(route, 200, services);
    });

    await page.goto(adminUrl("/services"));

    await expect(page.getByRole("heading", { name: "Услуги и цены" })).toBeVisible();
    await expect(page.getByTestId("service-row")).toHaveCount(32);

    const first = page.getByTestId("service-row").first();
    await first.getByRole("button", { name: "Изменить" }).click();
    await first.getByLabel("Цена").fill("1600");
    await first.getByRole("button", { name: "Сохранить" }).click();

    await expect(page.locator(".admin-success")).toHaveText("Изменения сохранены.");
    await expect(first.getByText(/1\s*600/)).toBeVisible();
    expect(patched).toBe(true);
  });

  test("keeps the toggled status when editing a service price afterwards", async ({ page }) => {
    await preparePanel(page);
    const service = serviceFixture({ price: 1500, is_active: true });
    const patches: Record<string, unknown>[] = [];

    await page.route(/\/api\/admin\/services(\/[0-9]+)?(\?.*)?$/, async (route) => {
      if (route.request().method() === "PATCH") {
        const patch = route.request().postDataJSON() as Record<string, unknown>;
        patches.push(patch);
        Object.assign(service, patch);
        await fulfillJson(route, 200, service);
        return;
      }
      await fulfillJson(route, 200, [service]);
    });

    await page.goto(adminUrl("/services"));
    const row = page.getByTestId("service-row").first();

    await row.getByRole("button", { name: "Деактивировать" }).click();
    await expect(row.getByText("Выключена")).toBeVisible();

    await row.getByRole("button", { name: "Изменить" }).click();
    await row.getByLabel("Цена").fill("1700");
    await row.getByRole("button", { name: "Сохранить" }).click();

    await expect(page.locator(".admin-success")).toHaveText("Изменения сохранены.");
    expect(patches).toHaveLength(2);
    expect(patches[0]).toEqual({ is_active: false });
    expect(patches[1]).toMatchObject({
      price: 1700,
      is_active: false,
      is_bookable_online: true,
    });
    await expect(row.getByText("Выключена")).toBeVisible();
    await expect(row.getByText(/1\s*700/)).toBeVisible();
  });

  test("creates and deletes a non-seed service through POST and DELETE", async ({ page }) => {
    await preparePanel(page);
    const services = [serviceFixture({ id: 1, seed_managed: true })];
    const requests: { method: string; url: string; body?: unknown }[] = [];
    let serviceLoads = 0;

    await page.route(/\/api\/admin\/services(\/[0-9]+)?(\?.*)?$/, async (route) => {
      const request = route.request();
      const method = request.method();
      if (method === "GET") {
        serviceLoads += 1;
        await fulfillJson(route, 200, services);
        return;
      }

      requests.push({
        method,
        url: new URL(request.url()).pathname,
        body: method === "DELETE" ? undefined : request.postDataJSON(),
      });

      if (method === "POST") {
        const body = request.postDataJSON() as Record<string, unknown>;
        const created = serviceFixture({
          ...body,
          id: 99,
          category_name: "Консультации",
          seed_managed: false,
        });
        services.push(created);
        await fulfillJson(route, 201, created);
        return;
      }

      if (method === "DELETE") {
        const id = Number(new URL(request.url()).pathname.split("/").pop());
        const index = services.findIndex((item) => item.id === id);
        if (index >= 0) services.splice(index, 1);
        await route.fulfill({ status: 204 });
        return;
      }

      await fulfillJson(route, 200, services[0]);
    });

    await page.goto(adminUrl("/services"));
    await expect(page.getByTestId("service-row")).toHaveCount(1);
    await expect(
      page.getByTestId("service-row").first().getByRole("button", { name: "Удалить" }),
    ).toHaveCount(0);

    await page.getByText("Добавить услугу").click();
    await page.getByLabel("Категория").selectOption({ label: "Консультации" });
    await page.getByLabel("Адрес (slug)").fill("consultation-new");
    await page.getByLabel("Код").fill("NEW-1");
    await page.getByLabel("Название").fill("Новая консультация");
    await page.getByLabel("Цена, ₽").fill("900");
    await page.getByLabel("Длительность, мин").fill("20");
    await page.getByRole("button", { name: "Создать услугу" }).click();

    await expect(page.locator(".admin-success")).toHaveText("Услуга добавлена.");
    const createRequest = requests.find((item) => item.method === "POST");
    expect(createRequest?.url).toBe("/api/admin/services");
    expect(createRequest?.body).toMatchObject({
      category_id: 1,
      slug: "consultation-new",
      code: "NEW-1",
      name: "Новая консультация",
      price: 900,
      duration_min: 20,
      is_active: true,
    });
    await expect.poll(() => serviceLoads).toBeGreaterThan(1);

    const createdRow = page.getByTestId("service-row").filter({ hasText: "Новая консультация" });
    await expect(createdRow).toBeVisible();
    page.once("dialog", (dialog) => dialog.accept());
    await createdRow.getByRole("button", { name: "Удалить" }).click();

    await expect(page.locator(".admin-success")).toHaveText("Услуга удалена.");
    expect(requests.find((item) => item.method === "DELETE")?.url).toBe(
      "/api/admin/services/99",
    );
    await expect(createdRow).toHaveCount(0);
  });

  test("shows a localized conflict when a service cannot be deleted", async ({ page }) => {
    await preparePanel(page);

    await page.route(/\/api\/admin\/services(\/[0-9]+)?(\?.*)?$/, async (route) => {
      if (route.request().method() === "DELETE") {
        await fulfillJson(route, 409, {
          detail: "Service has appointments; deactivate it instead",
        });
        return;
      }
      await fulfillJson(route, 200, [serviceFixture({ id: 5, seed_managed: false })]);
    });

    await page.goto(adminUrl("/services"));
    const row = page.getByTestId("service-row").first();
    page.once("dialog", (dialog) => dialog.accept());
    await row.getByRole("button", { name: "Удалить" }).click();

    await expect(row).toContainText("У услуги есть записи — деактивируйте её вместо удаления.");
    await expect(row).toHaveCount(1);
  });

  test("content editor only offers real SiteContent keys", async ({ page }) => {
    await preparePanel(page);
    await page.route("**/api/admin/content/*", (route) =>
      fulfillJson(route, 404, { detail: "Content not found" }),
    );

    await page.goto(adminUrl("/content"));

    await expect(page.getByRole("heading", { name: "Контент" })).toBeVisible();
    await expect(page.locator("textarea.admin-textarea")).toHaveCount(3);
    await expect(page.getByText("home.hero")).toBeVisible();
    await expect(page.getByText("home.about")).toBeVisible();
    await expect(page.getByText("contacts")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Врач" })).toHaveCount(0);
  });

  test("move dialog shows the saved slot after a successful move", async ({ page }) => {
    await preparePanel(page);
    const appointment = appointmentFixture({ start_at: "2026-12-20T10:00:00+03:00" });
    let patchBody: Record<string, unknown> | null = null;

    await page.route("**/api/admin/services", (route) =>
      fulfillJson(route, 200, [serviceFixture({ id: 7 })]),
    );
    await page.route(/\/api\/admin\/appointments(\/[0-9]+)?(\?.*)?$/, async (route) => {
      if (route.request().method() === "PATCH") {
        patchBody = route.request().postDataJSON() as Record<string, unknown>;
        await fulfillJson(
          route,
          200,
          appointmentFixture({
            id: appointment.id,
            start_at: "2026-12-22T15:00:00+03:00",
            end_at: "2026-12-22T15:30:00+03:00",
          }),
        );
        return;
      }
      await fulfillJson(route, 200, [appointment]);
    });

    await page.goto(adminUrl("/appointments?date=2026-12-20"));
    const row = page.getByTestId("appointment-row");
    await row.getByRole("button", { name: "Перенести" }).click();
    await row.getByLabel("Новая дата").fill("2026-12-22");
    await row.getByLabel("Новое время").fill("15:00");
    await row.getByRole("button", { name: "Сохранить" }).click();

    await expect.poll(() => patchBody).toEqual({
      start_at: "2026-12-22T15:00:00+03:00",
    });
    await expect(row.getByLabel("Новая дата")).toHaveCount(0);

    await row.getByRole("button", { name: "Перенести" }).click();
    await expect(row.getByLabel("Новая дата")).toHaveValue("2026-12-22");
    await expect(row.getByLabel("Новое время")).toHaveValue("15:00");
  });

  test("logout clears the admin cookie and returns to the login page", async ({ page, context }) => {
    await preparePanel(page);
    await mockDashboard(page);

    await page.goto(ADMIN_ENTRY_PATH);
    await expect(page.getByRole("heading", { name: "Обзор" })).toBeVisible();

    await page.getByRole("button", { name: "Выйти" }).click();
    await page.waitForURL((url) => url.pathname === ADMIN_LOGIN_PATH);

    const cookies = await context.cookies();
    expect(cookies.find((cookie) => cookie.name === "admin_token")).toBeUndefined();
  });

  test("falls back to the server logout when the JSON route fails", async ({ page, context }) => {
    await preparePanel(page);
    await mockDashboard(page);

    await page.goto(ADMIN_ENTRY_PATH);
    await expect(page.getByRole("heading", { name: "Обзор" })).toBeVisible();
    await page.route("**/api/admin/logout", (route) =>
      fulfillJson(route, 500, { error: "temporary failure" }),
    );

    await page.getByRole("button", { name: "Выйти" }).click();
    await page.waitForURL((url) => url.pathname === ADMIN_LOGIN_PATH);

    const cookies = await context.cookies();
    expect(cookies.find((cookie) => cookie.name === "admin_token")).toBeUndefined();
  });

  test("owner sees users and audit links", async ({ page }) => {
    await preparePanel(page, "owner");
    await mockDashboard(page);

    await page.goto(ADMIN_ENTRY_PATH);

    await expect(page.getByRole("link", { name: "Пользователи" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Аудит" })).toBeVisible();
    await expect(page.getByText("Владелец").first()).toBeVisible();
    await expect(page.getByRole("link", { name: "Календарь", exact: true })).toHaveAttribute(
      "href",
      adminUrl("/calendar"),
    );
    await expect(page.getByRole("link", { name: "Пользователи" })).toHaveAttribute(
      "href",
      adminUrl("/users"),
    );
  });

  test("admin role hides owner-only links and redirects from owner pages", async ({ page }) => {
    await preparePanel(page, "admin");
    await mockDashboard(page);

    await page.goto(ADMIN_ENTRY_PATH);

    await expect(page.getByRole("link", { name: "Пользователи" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Аудит" })).toHaveCount(0);

    await page.goto(adminUrl("/users"));
    await expect(page).toHaveURL((url) => url.pathname === ADMIN_ENTRY_PATH);
  });

  test("creates, edits login, password and status, then deletes a user", async ({ page }) => {
    await preparePanel(page, "owner");
    const users = [
      userFixture({ id: 1, username: "lyzlov", role: "owner", is_active: true }),
      userFixture({ id: 2, username: "operator", role: "admin", is_active: true }),
    ];
    const requests: { method: string; url: string; body?: unknown }[] = [];
    let userLoads = 0;

    await page.route(/\/api\/admin\/users(\/[0-9]+)?$/, async (route) => {
      const request = route.request();
      const method = request.method();
      const pathname = new URL(request.url()).pathname;
      if (method === "GET") {
        userLoads += 1;
        await fulfillJson(route, 200, users);
        return;
      }

      const body = method === "DELETE" ? undefined : request.postDataJSON();
      requests.push({ method, url: pathname, body });

      if (method === "POST") {
        const created = userFixture({
          ...(body as Record<string, unknown>),
          id: 3,
        }) as Record<string, unknown>;
        delete created.password;
        users.push(created as (typeof users)[number]);
        await fulfillJson(route, 201, created);
        return;
      }

      const id = Number(pathname.split("/").pop());
      const index = users.findIndex((item) => item.id === id);
      if (method === "PATCH") {
        const visible = { ...(body as Record<string, unknown>) };
        delete visible.password;
        users[index] = { ...users[index], ...visible };
        await fulfillJson(route, 200, users[index]);
        return;
      }

      if (method === "DELETE") {
        users.splice(index, 1);
        await route.fulfill({ status: 204 });
      }
    });

    await page.goto(adminUrl("/users"));
    await expect(page.getByRole("heading", { name: "Пользователи" })).toBeVisible();
    await expect(page.getByTestId("user-row")).toHaveCount(2);

    const selfRow = page.locator('[data-testid="user-row"][data-user-id="1"]');
    await expect(selfRow.getByRole("button", { name: "Удалить" })).toBeDisabled();

    await page.locator("#user-username").fill("new.admin");
    await page.locator("#user-password").fill("strong-password");
    await page.locator("#user-role").selectOption("admin");
    await page.getByRole("button", { name: "Создать", exact: true }).click();
    await expect(page.locator(".admin-success")).toHaveText("Пользователь создан.");
    await expect.poll(() => userLoads).toBeGreaterThan(1);
    expect(requests.find((item) => item.method === "POST")).toEqual({
      method: "POST",
      url: "/api/admin/users",
      body: { username: "new.admin", password: "strong-password", role: "admin" },
    });
    const createdRow = page.locator('[data-testid="user-row"][data-user-id="3"]');
    await expect(createdRow).toBeVisible();
    await expect(createdRow).toContainText("Активен");

    const row = page.locator('[data-testid="user-row"][data-user-id="2"]');
    await row.getByRole("button", { name: "Изменить" }).click();
    await expect(row.getByLabel("Новый пароль")).toHaveAttribute(
      "placeholder",
      "Оставьте пустым, чтобы не менять",
    );
    await row.getByLabel("Логин").fill("operator.renamed");
    await row.getByLabel("Новый пароль").fill("new-password-1");
    await row.getByRole("checkbox", { name: "Активен" }).uncheck();
    const loadsBeforePatch = userLoads;
    await row.getByRole("button", { name: "Сохранить" }).click();

    await expect(page.locator(".admin-success")).toHaveText("Изменения сохранены.");
    expect(requests.find((item) => item.method === "PATCH")).toEqual({
      method: "PATCH",
      url: "/api/admin/users/2",
      body: {
        username: "operator.renamed",
        password: "new-password-1",
        role: "admin",
        is_active: false,
      },
    });
    await expect.poll(() => userLoads).toBeGreaterThan(loadsBeforePatch);
    const renamedRow = page.locator('[data-testid="user-row"][data-user-id="2"]');
    await expect(renamedRow).toBeVisible();
    await expect(renamedRow).toContainText("Неактивен");

    page.once("dialog", (dialog) => dialog.accept());
    const loadsBeforeDelete = userLoads;
    await createdRow.getByRole("button", { name: "Удалить" }).click();
    await expect(page.locator(".admin-success")).toHaveText("Пользователь удалён.");
    expect(requests.find((item) => item.method === "DELETE")).toEqual({
      method: "DELETE",
      url: "/api/admin/users/3",
      body: undefined,
    });
    await expect.poll(() => userLoads).toBeGreaterThan(loadsBeforeDelete);
    await expect(createdRow).toHaveCount(0);
  });

  test("shows Russian errors for user update and delete conflicts", async ({ page }) => {
    await preparePanel(page, "owner");
    const users = [
      userFixture({ id: 1, username: "lyzlov", role: "owner", is_active: true }),
      userFixture({ id: 2, username: "operator", role: "admin", is_active: true }),
    ];

    await page.route(/\/api\/admin\/users(\/[0-9]+)?$/, async (route) => {
      const method = route.request().method();
      if (method === "PATCH") {
        await fulfillJson(route, 409, {
          detail: "Cannot demote or deactivate the last active owner",
        });
        return;
      }
      if (method === "DELETE") {
        await fulfillJson(route, 409, { detail: "Cannot delete the last active owner" });
        return;
      }
      await fulfillJson(route, 200, users);
    });

    await page.goto(adminUrl("/users"));
    const row = page.locator('[data-testid="user-row"][data-user-id="2"]');

    await row.getByRole("button", { name: "Изменить" }).click();
    await row.getByLabel("Логин").fill("operator.renamed");
    await row.getByRole("button", { name: "Сохранить" }).click();
    await expect(row.getByRole("alert")).toHaveText(
      "Нельзя понизить или деактивировать последнего активного владельца.",
    );

    await row.getByRole("button", { name: "Отмена" }).click();
    page.once("dialog", (dialog) => dialog.accept());
    await row.getByRole("button", { name: "Удалить" }).click();
    await expect(row.getByRole("alert")).toHaveText(
      "Нельзя удалить последнего активного владельца.",
    );
    await expect(row).toBeVisible();
  });

  test("shows a Russian error when user actions are forbidden", async ({ page }) => {
    await preparePanel(page, "owner");
    const users = [
      userFixture({ id: 1, username: "lyzlov", role: "owner", is_active: true }),
      userFixture({ id: 2, username: "operator", role: "admin", is_active: true }),
    ];

    await page.route(/\/api\/admin\/users(\/[0-9]+)?$/, async (route) => {
      if (route.request().method() === "GET") {
        await fulfillJson(route, 200, users);
        return;
      }
      await fulfillJson(route, 403, { detail: "Owner role required" });
    });

    await page.goto(adminUrl("/users"));
    const row = page.locator('[data-testid="user-row"][data-user-id="2"]');
    page.once("dialog", (dialog) => dialog.accept());
    await row.getByRole("button", { name: "Удалить" }).click();
    await expect(row.getByRole("alert")).toHaveText("Действие доступно только владельцу.");
  });

  test("public pages, sitemap and search expose no admin entry path", async ({ page }) => {
    await login(page);

    const paths = [
      "/",
      "/vrach",
      "/uslugi",
      "/zapis",
      "/informaciya",
      "/kontakty",
      "/karta-sajta",
      "/poisk",
      "/poisk?q=%D1%82%D0%B8%D0%BC%D0%BF%D0%B0%D0%BD%D0%BE%D0%BC%D0%B5%D1%82%D1%80%D0%B8%D1%8F",
    ];

    for (const path of paths) {
      await page.goto(path);

      const hrefs = await page
        .locator("a[href]")
        .evaluateAll((links) => links.map((link) => link.getAttribute("href") ?? ""));
      const adminHrefs = hrefs.filter(
        (href) =>
          href === "/admin" ||
          href.startsWith("/admin/") ||
          href === ADMIN_ENTRY_PATH ||
          href.startsWith(`${ADMIN_ENTRY_PATH}/`),
      );
      expect(adminHrefs, path).toEqual([]);

      const html = await page.content();
      expect(html, path).not.toContain(ADMIN_ENTRY_PATH);
    }
  });
});

test.describe("admin mobile sidebar", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("is inert and hidden from assistive tech while closed", async ({ page }) => {
    await preparePanel(page);
    await mockDashboard(page);
    await page.goto(ADMIN_ENTRY_PATH);

    const sidebar = page.locator("#admin-sidebar");
    await expect(sidebar).toHaveAttribute("aria-hidden", "true");
    expect(await sidebar.evaluate((element) => element.hasAttribute("inert"))).toBe(true);

    await page.getByRole("button", { name: "Открыть меню" }).click();
    await expect(sidebar).not.toHaveAttribute("aria-hidden", "true");
    expect(await sidebar.evaluate((element) => element.hasAttribute("inert"))).toBe(false);

    await page.keyboard.press("Escape");
    await expect(sidebar).toHaveAttribute("aria-hidden", "true");
    expect(await sidebar.evaluate((element) => element.hasAttribute("inert"))).toBe(true);
  });
});
