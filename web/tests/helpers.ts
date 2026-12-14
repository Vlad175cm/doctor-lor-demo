import { expect, type Page, type Route } from "@playwright/test";

/** Test-only secret path; production/local values come from ADMIN_ENTRY_PATH. */
export const ADMIN_ENTRY_PATH = process.env.ADMIN_ENTRY_PATH ?? "/test-admin-entry";
export const ADMIN_LOGIN_PATH = `${ADMIN_ENTRY_PATH}/login`;

export function adminUrl(path = ""): string {
  return `${ADMIN_ENTRY_PATH}${path}`;
}

export async function login(page: Page) {
  await page.goto("/gate");
  await page.getByLabel("Пароль").fill(process.env.DEMO_PASSWORD ?? "testpass");
  await page.getByRole("button", { name: "Войти" }).click();
  await page.waitForURL("/");
}

export async function openAccessibilityPanel(page: Page) {
  const trigger = page.getByRole("button", { name: "Для слабовидящих" });
  const dialog = page.getByRole("dialog", { name: "Настройки отображения" });

  // The header is a client component; retry until hydration attaches the click handler.
  await expect(async () => {
    await trigger.click();
    await expect(dialog).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 15_000 });
}

export type AdminRole = "owner" | "admin";

function b64url(value: string): string {
  return Buffer.from(value).toString("base64url");
}

/**
 * Builds an unsigned test JWT. The mock API accepts the `test-signature`
 * marker (and rejects `revoked-signature`), so route-handler tests can check
 * the server-side rejection path without a real FastAPI instance.
 */
export function makeAdminToken(role: AdminRole, signature = "test-signature"): string {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = b64url(
    JSON.stringify({ sub: "1", role, iat: now, exp: now + 8 * 60 * 60 }),
  );
  return `${header}.${payload}.${signature}`;
}

export const OWNER_TOKEN = makeAdminToken("owner");
export const ADMIN_TOKEN = makeAdminToken("admin");

export function fulfillJson(route: Route, status: number, body: unknown) {
  return route.fulfill({
    status,
    contentType: "application/json",
    body: JSON.stringify(body),
  });
}

/**
 * Gate login + an HttpOnly admin cookie (browser side) + a mocked
 * `/api/admin/me` for the shell. The server-side layout calls the mock API
 * configured in playwright.config.ts, which validates the same token.
 */
export async function preparePanel(page: Page, role: AdminRole = "owner") {
  await login(page);
  await page.context().addCookies([
    {
      name: "admin_token",
      value: role === "owner" ? OWNER_TOKEN : ADMIN_TOKEN,
      domain: "localhost",
      path: "/",
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
  await page.route("**/api/admin/me", (route) =>
    fulfillJson(route, 200, { id: 1, username: "lyzlov", role, is_active: true }),
  );
}
