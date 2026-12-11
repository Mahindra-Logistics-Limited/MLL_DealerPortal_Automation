import * as dotenv from 'dotenv';
import { defineConfig } from '@playwright/test';

dotenv.config(); // .env (Dealer Portal). CI secrets/environment variables take precedence.

/**
 * Dealer Portal suites: tests/Indent/{Inbound,MLL,Outbound,AssignDriverBA} and tests/Login.
 * (The demo framework has its own playwright.config.ts.)
 *
 *   BROWSER=chrome|chromium|msedge|firefox|webkit   default chrome (installed Google Chrome)
 *   HEADLESS=false                                    or pass --headed; default headless
 *   WORKERS, RETRIES, TRACE_MODE (retain-on-failure|on|off), VIEWPORT_WIDTH/HEIGHT (headless size)
 */
const browser = process.env.BROWSER ?? 'chrome';
const browserName = browser === 'firefox' || browser === 'webkit' ? browser : 'chromium';
const channel = browser === 'chrome' || browser === 'msedge' ? browser : undefined;

export default defineConfig({
  testDir: './tests',
  testMatch: ['Indent/**/*.spec.ts', 'Login/**/*.spec.ts', 'SOW/**/*.spec.ts'], // a new area = a new folder under tests/ + add 'Area/**/*.spec.ts' here
  outputDir: 'test-results/dealer',
  fullyParallel: false,
  workers: Number(process.env.WORKERS ?? 1),
  forbidOnly: !!process.env.CI,
  // Retries are OFF by default: a retry of a scenario that already created an indent would create a SECOND indent
  // and could hide a real defect. Opt in with RETRIES=1 only for infrastructure flakiness; each attempt is reported.
  retries: Number(process.env.RETRIES ?? 0),
  timeout: Number(process.env.TEST_TIMEOUT_MS ?? 900_000),
  expect: { timeout: Number(process.env.EXPECT_TIMEOUT_MS ?? 15_000) },
  reporter: [
    ['list'],
    ['./utilities/report/dealerSummaryReporter.ts', { outputFolder: 'reports/dealer' }],
    ['html', { outputFolder: 'reports/dealer/html', open: 'never' }],
    ['json', { outputFile: 'reports/dealer/results.json' }],
    ['junit', { outputFile: 'reports/dealer/junit.xml' }],
    // Allure: raw results -> reports/allure-results ; build the report with `npm run allure:generate`, open it with `npm run allure:open`.
    ['allure-playwright', {
      resultsDir: 'reports/allure-results',
      detail: true,
      suiteTitle: false,
      environmentInfo: {
        Application: 'Dealer Portal',
        Environment: process.env.APP_ENV ?? 'QA',
        Portal: (() => { try { return new URL(process.env.BASE_URL ?? 'https://dealerportal.mllqa.com').host; } catch { return 'unknown'; } })(),
        Browser: browser,
        Node: process.version,
      },
    }],
  ],
  use: {
    headless: process.env.HEADLESS === 'true', // visible browser by default; HEADLESS=true (CI) hides it
    actionTimeout: Number(process.env.ACTION_TIMEOUT_MS ?? 20_000),
    navigationTimeout: Number(process.env.NAVIGATION_TIMEOUT_MS ?? 60_000),
    // Traces/screenshots are collected by the fixture (traces start after login so credentials are never recorded).
    trace: 'off',
    screenshot: 'off',
    launchOptions: {
      args: ['--start-maximized'],
      // Slows every browser action (ms) so you can follow it. 0 in headless runs. Override with SLOW_MO=0.
      slowMo: Number(process.env.SLOW_MO ?? (process.env.HEADLESS === 'true' ? 0 : 400)),
    },
  },
  projects: [{ name: browser, use: { browserName, channel } }],
});
