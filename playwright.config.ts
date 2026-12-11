import * as dotenv from 'dotenv';

dotenv.config({ path: '.env.demo' }); // the demo/mock framework keeps its settings apart from the Dealer Portal .env
import { defineConfig } from '@playwright/test';

/**
 * Browser, headed/headless, output folders and timeouts are driven by environment variables that
 * scripts/execute-configured-tests.ts sets from config/execution-config.json.
 * Running `npx playwright test tests/<ID>/<ID>.spec.ts` directly also works (defaults below).
 */
const browser = process.env.PW_BROWSER ?? 'chrome';
const browserName = browser === 'firefox' || browser === 'webkit' ? browser : 'chromium';
const channel = browser === 'chrome' || browser === 'msedge' ? browser : undefined;

export default defineConfig({
  testDir: './tests',
  testMatch: '**/TC_*/*.spec.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: Number(process.env.PW_TEST_TIMEOUT ?? 60000),
  expect: { timeout: 10000 },
  outputDir: process.env.PW_OUTPUT_DIR ?? 'test-results',
  reporter: [
    ['list'],
    ['json', { outputFile: process.env.PW_JSON_FILE ?? 'test-results/pw-report.json' }],
    ['html', { outputFolder: process.env.PW_HTML_DIR ?? 'playwright-report', open: 'never' }],
  ],
  use: {
    baseURL: process.env.BASE_URL,
    headless: process.env.PW_HEADLESS !== 'false',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    trace: 'off', // traces are started by the authenticated fixture AFTER login (see src/fixtures)
    actionTimeout: 15000,
    navigationTimeout: 30000,
  },
  projects: [{ name: browser, use: { browserName, channel } }],
});
