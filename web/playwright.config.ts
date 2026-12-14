import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.PLAYWRIGHT_PORT ?? 3100);
const baseURL = `http://localhost:${PORT}`;
const executablePath = process.env.PLAYWRIGHT_CHROME_PATH;
// Test-only secret path. Production and local values come from the env.
const ADMIN_ENTRY_PATH = process.env.ADMIN_ENTRY_PATH ?? "/test-admin-entry";
const MOCK_API_PORT = Number(process.env.MOCK_API_PORT ?? 3201);
const MOCK_API_URL = `http://127.0.0.1:${MOCK_API_PORT}`;

export default defineConfig({
  testDir: "./tests",
  testMatch: "**/*.spec.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: [["list"]],
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    launchOptions: executablePath ? { executablePath } : undefined,
  },
  // E2E uses Next dev + the memory limiter. The local mock API answers
  // `/admin/me` for the server-side session guard (and fails `/public/*` with
  // 503 so the public proxy still exercises its fail-closed path).
  webServer: [
    {
      command: "node tests/mock-admin-api.mjs",
      url: `${MOCK_API_URL}/health`,
      reuseExistingServer: false,
      timeout: 30_000,
      env: { MOCK_API_PORT: String(MOCK_API_PORT) },
    },
    {
      command: `npm run dev -- --port ${PORT}`,
      url: `${baseURL}/gate`,
      reuseExistingServer: false,
      timeout: 180_000,
      env: {
        DEMO_PASSWORD: "testpass",
        DEMO_SESSION_SECRET: "test-secret-0123456789abcdef0123456789abcdef",
        RATE_LIMIT_MODE: "memory",
        ADMIN_ENTRY_PATH,
        // E2E simulates a trusted reverse proxy so per-IP gate limits work.
        TRUSTED_PROXY_IP: "1",
        API_BASE_URL: MOCK_API_URL,
        API_INTERNAL_TOKEN: "test-internal-token",
      },
    },
  ],
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
});
