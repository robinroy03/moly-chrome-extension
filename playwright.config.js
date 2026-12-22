import { defineConfig } from "@playwright/test";

// Each test starts its own Chromium with the extension in it.
export default defineConfig({
  testDir: "test/e2e",
  fullyParallel: true,
  workers: process.env.CI ? 2 : 4,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
});
