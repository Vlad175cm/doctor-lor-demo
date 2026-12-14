import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.PUBLIC_DATA_PORT ?? 3211);
const API_PORT = Number(process.env.PUBLIC_DATA_API_PORT ?? 3212);
const baseURL = `http://localhost:${PORT}`;
const apiURL = `http://127.0.0.1:${API_PORT}`;
const executablePath = process.env.PLAYWRIGHT_CHROME_PATH;
const ADMIN_ENTRY_PATH = process.env.ADMIN_ENTRY_PATH ?? "/test-admin-entry";

// Read by tests/public-data.spec.ts to switch the mock between healthy and
// failing mode and to skip the spec when the default config runs it.
process.env.PUBLIC_DATA_API_URL = apiURL;

export default defineConfig({
  testDir: "./tests",
  testMatch: "public-data.spec.ts",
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
  webServer: [
    {
      command: "node tests/fixtures/mock-public-api.mjs",
      url: `${apiURL}/health`,
      reuseExistingServer: false,
      timeout: 30_000,
      env: { MOCK_API_PORT: String(API_PORT) },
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
        TRUSTED_PROXY_IP: "1",
        // Keep this server out of the `.next` directory used by other agents.
        NEXT_DIST_DIR: ".next-e2e",
        API_BASE_URL: `${apiURL}/api`,
        API_INTERNAL_TOKEN: "test-token",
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
