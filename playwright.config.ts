import { defineConfig } from "@playwright/test";
const pages = process.env.STRINGCRAFT_E2E_PAGES === "1";
const preview = pages
  ? "http://127.0.0.1:5190/Stringcraft/"
  : "http://127.0.0.1:5173";
export default defineConfig({
  testDir: "./tests/e2e",
  ...(pages
    ? { testMatch: "pages-recovery.spec.ts" }
    : { testIgnore: "pages-recovery.spec.ts" }),
  timeout: 120000,
  expect: { timeout: 20000 },
  workers: 1,
  use: {
    baseURL: process.env.TEST_BASE_URL ?? preview,
    headless: true,
    viewport: { width: 1440, height: 1050 },
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
    ...(process.env.PLAYWRIGHT_CHANNEL
      ? { channel: process.env.PLAYWRIGHT_CHANNEL }
      : {}),
  },
  webServer: process.env.TEST_BASE_URL
    ? undefined
    : {
        command: pages
          ? "node node_modules/vite/bin/vite.js preview --host 127.0.0.1 --port 5190 --strictPort --outDir dist-pages --base /Stringcraft/"
          : "node node_modules/vite/bin/vite.js preview --host 127.0.0.1 --port 5173",
        url: preview,
        reuseExistingServer: !process.env.CI,
      },
});
