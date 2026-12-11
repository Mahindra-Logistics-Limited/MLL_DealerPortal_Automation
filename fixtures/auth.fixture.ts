import * as fs from 'node:fs';
import { test as base, expect } from '@playwright/test';
import type { Role, ScenarioConfig, ScenarioData } from '../pages/types/dealer.types';
import { ScenarioLogger } from '../utilities/logger';
import { createScenarioData } from '../utilities/testDataFactory';
import { RoleSessions } from './roleSessions';

export interface ScenarioContext {
  config: ScenarioConfig;
  /** Created on first use (and only once). Contains the Reference Number and, later, the Indent ID. */
  readonly data: ScenarioData;
  /** Data of the run performed by the given role (the Customer's run is `data`; every other role gets its own indent, created once). */
  dataFor(role: Role): ScenarioData;
  log: ScenarioLogger;
  roles: RoleSessions;
  /** Records the Indent ID / Reference Number as test annotations and an attachment (shows up in all reports). */
  publishIdentifiers(role?: Role): Promise<void>;
}

/**
 * Every Dealer Portal spec imports `test` from here.
 *   test.use({ scenarioConfig: inboundConfig })   selects the suite's independent configuration
 *   test('...', async ({ scenario }) => { ... })   gives the test its own data, logger and role sessions
 * Nothing is global: two tests running in parallel have separate data and separate browser contexts.
 */
export const test = base.extend<{ scenarioConfig: ScenarioConfig; scenario: ScenarioContext }>({
  scenarioConfig: [undefined as unknown as ScenarioConfig, { option: true }],

  scenario: async ({ browser, scenarioConfig }, use, testInfo) => {
    const config = scenarioConfig;
    const log = new ScenarioLogger(config.scenarioId, testInfo.outputPath('execution.log'));
    const maximized = testInfo.project.use.headless === false;
    const roles = new RoleSessions(browser, testInfo, log, maximized, config.suite);
    const runs = new Map<Role, ScenarioData>();
    const dataFor = (role: Role) => {
      if (!runs.has(role)) runs.set(role, createScenarioData(config));
      return runs.get(role)!;
    };
    // The Customer keeps the original file/annotation names; other roles are prefixed with their name.
    const fileName = (role: Role) => (role === 'customer' ? 'scenario-data.json' : `scenario-data-${role}.json`);
    const attachName = (role: Role) => (role === 'customer' ? 'scenario-data' : `scenario-data-${role}`);

    const context: ScenarioContext = {
      config,
      log,
      roles,
      get data() {
        return dataFor('customer');
      },
      dataFor,
      async publishIdentifiers(role: Role = 'customer') {
        const d = dataFor(role);
        const p = role === 'customer' ? '' : `${role}: `;
        testInfo.annotations.push({ type: `${p}referenceNumber`, description: d.referenceNumber });
        if (d.indentId) testInfo.annotations.push({ type: `${p}indentId`, description: d.indentId });
        if (d.lrNumber) testInfo.annotations.push({ type: `${p}lrNumber`, description: `${d.lrNumber} (Indent ${d.indentId})` });
        if (d.tripNumber) testInfo.annotations.push({ type: `${p}tripNumber`, description: `${d.tripNumber} (Indent ${d.indentId})` });
        const file = testInfo.outputPath(fileName(role));
        fs.writeFileSync(file, JSON.stringify(d, null, 2));
        if (!testInfo.attachments.some((a) => a.name === attachName(role))) {
          await testInfo.attach(attachName(role), { path: file, contentType: 'application/json' });
        }
      },
    };

    await use(context);
    await log.flush(); // failure screenshots still being taken

    // Teardown: runs for pass and fail. On failure every still-open role gets screenshot, trace and diagnostics.
    const failed = testInfo.status !== testInfo.expectedStatus && testInfo.status !== 'skipped';
    // Viewing aid for headed runs: keep the browser open for a few seconds at the end (PAUSE_AT_END_MS, 0 = off).
    const pauseMs = maximized ? Number(process.env.PAUSE_AT_END_MS ?? 2000) : 0;
    if (pauseMs > 0 && roles.hasOpenSessions()) await new Promise((r) => setTimeout(r, pauseMs));
    await roles.closeAll(failed);
    for (const [role, data] of runs) {
      const file = testInfo.outputPath(fileName(role));
      fs.writeFileSync(file, JSON.stringify(data, null, 2));
      if (!testInfo.attachments.some((a) => a.name === attachName(role))) {
        await testInfo.attach(attachName(role), { path: file, contentType: 'application/json' });
      }
    }
    await testInfo.attach('execution-log', { path: log.file, contentType: 'text/plain' });
  },
});

export { expect };
