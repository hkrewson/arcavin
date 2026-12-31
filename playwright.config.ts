import { defineConfig, devices } from '@playwright/test';
export default defineConfig({
  testDir: './apps/web/tests',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:5175',
    trace: 'retain-on-failure',
    launchOptions: process.env.ARCAVIN_CHROMIUM_PATH ? { executablePath: process.env.ARCAVIN_CHROMIUM_PATH } : {},
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  // Contract tests must never send synthetic tokens to a running developer API.
  webServer: { env: { ARCAVIN_MOCK_API: "1" }, command: 'npm run dev --workspace @arcavin/web -- --port 5175', url: 'http://127.0.0.1:5175', reuseExistingServer: false },
});
