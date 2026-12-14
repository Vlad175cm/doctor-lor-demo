import { createHmac, randomInt } from "node:crypto";
import { test, expect } from "@playwright/test";
import { ADMIN_ENTRY_PATH, login } from "./helpers";

const PASSWORD = process.env.DEMO_PASSWORD ?? "testpass";

test.describe("password gate", () => {
  test("redirects anonymous visitors to /gate", async ({ page }) => {
    await page.goto("/uslugi");

    await expect(page).toHaveURL(/\/gate$/);
    await expect(page.getByRole("heading", { name: "Вход на сайт" })).toBeVisible();
    await expect(page.locator("body")).not.toContainText(/демо/i);
    await expect(page.locator("body")).not.toContainText(/зарубежной инфраструктуре/i);
    await expect(page.locator("body")).not.toContainText(/юридическая проверка/i);
  });

  test("uses a password field with numeric input hints", async ({ page }) => {
    await page.goto("/gate");

    const password = page.locator('input[type="password"]');
    await expect(password).toHaveAttribute("inputmode", "numeric");
    await expect(password).toHaveAttribute("pattern", "[0-9]*");
    await expect(password).toHaveAttribute("autocomplete", "off");
    await expect(page.getByRole("button", { name: "Войти" })).toBeVisible();
  });

  test("shows an error for a wrong password", async ({ page }) => {
    await page.goto("/gate");

    await page.getByLabel("Пароль").fill("0000");
    await page.getByRole("button", { name: "Войти" }).click();

    await expect(page.locator("#gate-error")).toHaveText("Неверный пароль");
    await expect(page).toHaveURL(/\/gate$/);
  });

  test("opens the site with the correct password and keeps the session", async ({ page, context }) => {
    await page.goto("/gate");
    await page.getByLabel("Пароль").fill(PASSWORD);
    await page.getByRole("button", { name: "Войти" }).click();

    await page.waitForURL("/");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("ЛОР-кабинет");

    const cookies = await context.cookies();
    const session = cookies.find((cookie) => cookie.name === "demo_access");
    expect(session).toBeTruthy();
    expect(session?.httpOnly).toBe(true);
    expect(session?.expires).toBe(-1);
    expect(session?.sameSite).toBe("Lax");

    await page.goto("/uslugi");
    await expect(page.getByRole("heading", { name: "Услуги и цены" })).toBeVisible();

    await page.reload();
    await expect(page.getByRole("heading", { name: "Услуги и цены" })).toBeVisible();
    await expect(page).not.toHaveURL(/\/gate$/);
  });

  test("asks for the password again after cookies are cleared", async ({ page, context }) => {
    await page.goto("/gate");
    await page.getByLabel("Пароль").fill(PASSWORD);
    await page.getByRole("button", { name: "Войти" }).click();
    await page.waitForURL("/");

    await context.clearCookies();
    await page.goto("/vrach");

    await expect(page).toHaveURL(/\/gate$/);
  });

  test("rejects a tampered session cookie", async ({ page, context }) => {
    await context.addCookies([
      { name: "demo_access", value: "9999999999999.invalid-signature", domain: "localhost", path: "/" },
    ]);

    await page.goto("/");

    await expect(page).toHaveURL(/\/gate$/);
  });

  test("rejects an expired signed session cookie", async ({ page, context }) => {
    const expiresAt = Date.now() - 1_000;
    const signature = createHmac("sha256", "test-secret-0123456789abcdef0123456789abcdef")
      .update(String(expiresAt))
      .digest("base64url");

    await context.addCookies([
      {
        name: "demo_access",
        value: `${expiresAt}.${signature}`,
        domain: "localhost",
        path: "/",
      },
    ]);

    await page.goto("/");

    await expect(page).toHaveURL(/\/gate$/);
  });

  test("returns 404 for direct /admin paths and redirects unknown API routes to the gate", async ({
    request,
  }) => {
    const admin = await request.get("/admin", { maxRedirects: 0 });
    expect(admin.status()).toBe(404);

    const adminLogin = await request.get("/admin/login", { maxRedirects: 0 });
    expect(adminLogin.status()).toBe(404);

    const api = await request.get("/api/anything", { maxRedirects: 0 });
    expect(api.status()).toBe(307);
    expect(api.headers()["location"]).toContain("/gate");
  });

  test("keeps /api/public behind the gate but reaches the proxy with a session", async ({
    page,
    request,
  }) => {
    const anonymous = await request.get("/api/public/services", { maxRedirects: 0 });
    expect(anonymous.status()).toBe(307);
    expect(anonymous.headers()["location"]).toContain("/gate");

    const anonymousRoot = await request.get("/api/public", { maxRedirects: 0 });
    expect(anonymousRoot.status()).toBe(307);
    expect(anonymousRoot.headers()["location"]).toContain("/gate");

    await login(page);

    const authenticatedRoot = await page.request.get("/api/public", { maxRedirects: 0 });
    expect(authenticatedRoot.status()).not.toBe(307);
    expect(authenticatedRoot.headers()["location"]).toBeUndefined();

    const authenticated = await page.request.get("/api/public/services", {
      maxRedirects: 0,
    });
    expect(authenticated.status()).toBe(503);
    expect(authenticated.headers()["location"]).toBeUndefined();
    expect(await authenticated.json()).toEqual({
      error: "Онлайн-запись временно недоступна",
    });
  });

  test("keeps the secret admin entry behind the gate", async ({ request }) => {
    const entry = await request.get(ADMIN_ENTRY_PATH, { maxRedirects: 0 });

    expect(entry.status()).toBe(307);
    expect(entry.headers()["location"]).toContain("/gate");
  });

  test("keeps /api/gate reachable without a session", async ({ request }) => {
    const response = await request.post("/api/gate", {
      data: { password: "0000" },
      headers: { "x-real-ip": "198.51.100.25" },
    });

    expect(response.status()).toBe(401);
  });

  test("rate limits repeated wrong attempts for one IP", async ({ request }) => {
    // A fresh IP keeps the test independent from a long-running local server.
    const headers = { "x-real-ip": `198.51.100.${randomInt(1, 254)}` };

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await request.post("/api/gate", {
        data: { password: "0000" },
        headers,
      });
      expect(response.status()).toBe(401);
    }

    const blocked = await request.post("/api/gate", {
      data: { password: "0000" },
      headers,
    });
    expect(blocked.status()).toBe(429);
  });
});
