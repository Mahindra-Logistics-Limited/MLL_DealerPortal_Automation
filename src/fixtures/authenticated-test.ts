import { test as base, expect } from '@playwright/test';
import type { TestContext } from '../base/BaseTestCase';
import { getAppEnv } from '../config/env';
import { LoginPage } from '../pages/LoginPage';
import { ResultRecorder } from '../utils/ResultRecorder';
import { RunState } from '../utils/RunState';

/**
 * Every spec imports `test` from here. Before the test body runs, this fixture:
 *   1. reads URL/credentials from the environment (never hardcoded)
 *   2. logs in with the common LoginPage and verifies the Dashboard
 *   3. only THEN starts the trace, so credentials typed during login are never recorded in trace files
 * If login fails the test fails with a clear message and a screenshot with the credential fields masked.
 */
export const test = base.extend<{ tc: TestContext }>({
  tc: async ({ page, context }, use, testInfo) => {
    const env = getAppEnv();
    const testCaseId = testInfo.title.split(/\s+/)[0];
    const recorder = new ResultRecorder(process.env.TC_RESULT_FILE ?? testInfo.outputPath('tc-result.json'), testCaseId);

    const loginPage = new LoginPage(page);
    try {
      await loginPage.loginAndVerifyDashboard(env);
      recorder.login('PASSED');
    } catch (e) {
      const shot = testInfo.outputPath('login-failure.png');
      await loginPage.maskedScreenshot(shot);
      await testInfo.attach('login-failure', { path: shot, contentType: 'image/png' }).catch(() => undefined);
      recorder.login('FAILED', (e as Error).message);
      throw e;
    }

    const traceMode = process.env.TRACE_MODE ?? 'retain-on-failure';
    if (traceMode !== 'off') await context.tracing.start({ screenshots: true, snapshots: true });

    await use({ page, runState: new RunState(), recorder });

    if (traceMode !== 'off') {
      const failed = testInfo.status !== testInfo.expectedStatus;
      if (traceMode === 'on' || failed) {
        const tracePath = testInfo.outputPath('trace.zip');
        await context.tracing.stop({ path: tracePath });
        await testInfo.attach('trace', { path: tracePath, contentType: 'application/zip' });
      } else {
        await context.tracing.stop();
      }
    }
    recorder.flush();
  },
});

export { expect };
