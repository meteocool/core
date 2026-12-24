import { defineConfig, devices } from "@playwright/test";

/**
 * The UI tests: the whole app in real browsers, driven the way a reader does.
 *
 * They catch what the unit tests under scripts/tests cannot, a change in one
 * part of the screen breaking another (a sheet that hides the tray, a pill
 * that covers another). CI runs them (.github/workflows/ui-tests.yml): beside
 * the deploy on develop, and before it on main, where a failure stops it.
 *
 * Offline: the backend's answers are recorded once and replayed, on the
 * recording's clock, so a run depends on nothing but the repository
 * (tests/ui/README.md). An iPhone in WebKit, the closest a desktop gets to
 * the iOS app's web view, and a desktop Chromium.
 *
 * `npm run test:ui:record` (UI_RECORD=1) runs the recorder instead of the
 * specs, against the dev server's default backend, next.
 */
const PORT = 8130;
const recording = Boolean(process.env.UI_RECORD);

/**
 * CI's machines run Linux on four cores without a GPU: the processor draws
 * every pixel of both maps. So there one test runs at a time, with longer to
 * wait, and the screen has fewer pixels for the same layout; a spec about
 * pixels sets its own `deviceScaleFactor`.
 */
const ci = Boolean(process.env.CI);

/**
 * Chromium there draws with Mesa's software Vulkan (the workflow installs it)
 * rather than its own SwiftShader, three times slower on the 3D map. Only the
 * full browser can, not the headless shell Playwright runs by default.
 */
const softwareVulkan = {
  channel: "chromium",
  launchOptions: {
    args: ["--use-angle=vulkan", "--enable-features=Vulkan", "--disable-vulkan-surface", "--ignore-gpu-blocklist"],
  },
};

/**
 * The dev server's proxy targets (vite.config.ts): nowhere, for the specs. A
 * request a page sends as it closes is past the test's answers, and would
 * reach the backend otherwise. The recorder reaches the server's default.
 */
const nowhere = Object.fromEntries(["API", "SOCKET", "AIR", "DATA", "TILES", "GEOCODING"].map((name) => [`MC_${name}`, "http://127.0.0.1:9"]));

export default defineConfig({
  testDir: "tests/ui",
  fullyParallel: true,
  forbidOnly: ci,
  retries: ci ? 1 : 0,
  workers: ci ? 1 : undefined,
  reporter: [["list"], ["html", { open: "never" }]],
  timeout: ci ? 90_000 : 45_000,
  expect: { timeout: ci ? 20_000 : 10_000 },
  use: {
    baseURL: `http://localhost:${PORT}`,
    locale: "en-US",
    timezoneId: "Europe/Berlin",
    // The service worker would answer requests the tests route, and cache
    // one run's app for the next.
    serviceWorkers: "block",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: recording
    ? [{ name: "record", testMatch: "record.ts" }]
    : [
      { name: "iphone", use: { ...devices["iPhone 15"], ...(ci && { deviceScaleFactor: 1 }) } },
      {
        name: "desktop",
        use: {
          ...devices["Desktop Chrome"],
          viewport: { width: 1440, height: 900 },
          ...(ci && { deviceScaleFactor: 0.5, ...softwareVulkan }),
        },
      },
    ],
  webServer: {
    command: `npx vite --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    // Always its own: a server already on the port may be another session's,
    // on another branch, or one proxying to another backend. A taken port
    // fails the run outright (--strictPort) rather than testing the wrong app.
    reuseExistingServer: false,
    timeout: 120_000,
    env: recording ? {} : nowhere,
  },
});
