import * as fs from 'node:fs';
import * as path from 'node:path';
import { expect, test } from '../../fixtures/auth.fixture';
import type { Role, ScenarioConfig } from '../types/dealer.types';
import { combinationValues, IndentAssignmentCombinationFlow } from './IndentAssignmentCombinationFlow';
import { buildCombos, describeCombo, GPS_LABEL, type ComboResult, type VehicleField } from './IndentAssignmentCombinations';
import { writeCombinationWorkbook } from '../../utilities/report/combinationExcel';
import { labelAllure } from '../../utilities/allureLabels';
import { comboPage, type CombinationRunData } from '../../utilities/report/combinationHtml';

const ROLE_LABEL: Record<Role, string> = { customer: 'Customer', operationsManager: 'Operations Manager' };

export interface CombinationSuiteOptions {
  /**
   * true: Login -> combination -> View LR Details validation -> Logout, then a fresh login for the next combination.
   * false (default): one login for all combinations.
   */
  loginPerCombination?: boolean;
  /** The combinations this spec runs (e.g. ['CMB-22', 'CMB-24']); all 24 when omitted. COMBOS=... in the environment overrides it. */
  combos?: string[];
  /** 'none' when Create Indent has no Vehicle field for this service (Outbound Own Power-SURFACE). Default 'dropdown'. */
  vehicleField?: VehicleField;
}

/**
 * Create Indent with every combination of the optional BA, Driver, GPS and Vehicle fields (2 x 2 x 3 x 2 = 24), one after the other.
 *
 * Vehicle without Driver (and Driver without Vehicle) must be refused at Next; every other combination must create the indent,
 * and View LR Details must show the indent data and the BA / Driver / Vehicle / GPS given at creation, as described in
 * IndentAssignmentCombinations.ts. A combination that fails does not stop the next ones. The results (with Trip and LR numbers
 * and the test data) are written to an Excel workbook in reports/dealer/combinations/ when the run ends.
 * The role is always logged out, pass or fail.
 *
 * Run a subset with  COMBOS=CMB-08,CMB-22
 */
export function defineCombinationSuite(config: ScenarioConfig, companyLabel: string, options: CombinationSuiteOptions = {}): void {
  // Combination runs are done with the Operations Manager login only (user rule); there is no Customer combination run.
  const role: Role = 'operationsManager';
  const perCombo = options.loginPerCombination ?? false;
  const roleLabel = ROLE_LABEL[role];
  test.use({ scenarioConfig: config });

  const values = combinationValues(config.suite);
  const fromEnv = (process.env.COMBOS ?? '').split(',').map((x) => x.trim().toUpperCase()).filter(Boolean);
  const selected = fromEnv.length ? fromEnv : (options.combos ?? []).map((x) => x.toUpperCase());
  const vehicleField: VehicleField = options.vehicleField ?? 'dropdown';
  const combos = buildCombos(vehicleField).filter((c) => selected.length === 0 || selected.includes(c.id));

  test(`${roleLabel} ${companyLabel} - Create Indent with BA / Driver / GPS / Vehicle combinations (${combos.length})`, async ({ scenario }) => {
    // About 2.5 minutes per created indent and 1 minute per blocked combination (plus a login per combination when asked).
    test.setTimeout(Number(process.env.COMBO_TIMEOUT_MIN ?? 240) * 60_000);
    const scenarioId = `${config.suite.toUpperCase()}_${roleLabel.replace(/\s+/g, '')}_AssignmentCombinations`;
    const info = test.info();
    info.annotations.push({ type: 'company', description: config.suite });
    info.annotations.push({ type: 'scenarioId', description: scenarioId });
    info.annotations.push({ type: 'loggedInAs', description: roleLabel });
    await labelAllure({ company: config.suite, flow: 'Create Indent - BA/Driver/GPS/Vehicle combinations', scenarioId, role: roleLabel });

    const results: ComboResult[] = [];
    const i = config.indent;
    const runData: CombinationRunData = {
      company: companyLabel,
      role: roleLabel,
      values,
      results,
      common: [
        ['Company', companyLabel],
        ['Logged in as', roleLabel],
        ['Indent type', String(i.type)],
        ['Movement type', String(i.movementType)],
        ['Customer', String(i.customer)],
        ['Service', String(i.service)],
        ['Vehicle type', String(i.vehicleType)],
        ['Consignor', String(i.consignor)],
        ['Consignee', String(i.consignee)],
      ],
    };
    let crashed = true; // stays true if anything throws outside a combination (e.g. the single login)
    const flow = new IndentAssignmentCombinationFlow(scenario, values, role);
    const logout = (failed: boolean) =>
      test.step(`Logout ${roleLabel}`, () => flow.logout(failed)).catch((e) => console.warn(`[logout] ${(e as Error).message.split(String.fromCharCode(10))[0]}`));
    try {
      if (!perCombo) await test.step(`Login as ${roleLabel} (once for all combinations)`, () => flow.login());
      for (const combo of combos) {
        await test.step(`${combo.id} - ${describeCombo(combo)}`, async () => {
          let result: ComboResult | undefined;
          if (perCombo) {
            try {
              await test.step(`Login as ${roleLabel}`, () => flow.login());
            } catch (e) {
              result = flow.loginFailed(combo, e);
              results.push(result);
              console.log(`[${combo.id}] FAIL | ${describeCombo(combo)} | ${result.actual}`);
              await logout(true);
              return;
            }
          }
          try {
            result = await flow.run(combo);
          } finally {
            // Login per combination: log out after every combination, pass or fail (evidence is kept when it failed).
            if (perCombo) await logout(!result || result.status === 'FAIL');
          }
          results.push(result);
          // The combination's tables (test data, Indent / LR / Trip, ULIP checks in green / red) as a page of its own in the report.
          await info
            .attach(`${combo.id} - ${result.tripNumber ? `Trip ${result.tripNumber}` : describeCombo(combo)} - details`, { body: comboPage(result, runData), contentType: 'text/html' })
            .catch(() => undefined);
          console.log(`[${combo.id}] ${result.status} | ${describeCombo(combo)} | Indent ${result.indentId || '-'} LR ${result.lrNumber || '-'} Trip ${result.tripNumber || '-'} | ${result.actual}`);
          // Recorded, not thrown: the remaining combinations still run. The test fails at the end if any combination failed.
        });
      }
      crashed = false;
    } finally {
      // Always log out, pass or fail (screenshot / trace / diagnostics are collected when anything failed), like every other test case. Done before the Excel is written so the logout is in its Execution Log.
      // With a login per combination this is only a safety net: it does nothing when the role is already logged out.
      const anyFailed = crashed || results.some((r) => r.status === 'FAIL');
      await logout(anyFailed);
      if (results.length > 0) {
        // Read by the summary report: overview table, Trip links and the detail tables per combination.
        const json = info.outputPath('combination-results.json');
        fs.writeFileSync(json, JSON.stringify(runData, null, 2));
        await info.attach('combination-results', { path: json, contentType: 'application/json' }).catch(() => undefined);
        const file = await writeCombinationWorkbook(
          results,
          {
            title: 'Create Indent - BA / Driver / GPS / Vehicle combinations',
            vehicleField,
            log: scenario.log.entries,
            values,
            common: runData.common,
            company: companyLabel,
            role: roleLabel,
            environment: `QA (${new URL(process.env.BASE_URL ?? 'https://dealerportal.mllqa.com').host})`,
            testData: [
              ['Company', companyLabel],
              ['Logged in as', `${roleLabel} (${companyLabel} ${roleLabel} login) - ${perCombo ? 'a new login for every combination, logged out after each' : 'one login for all combinations'}`],
              ['Indent type', String(i.type)],
              ['Movement type', String(i.movementType)],
              ['Customer', String(i.customer)],
              ['Service', String(i.service)],
              ['Vehicle type', String(i.vehicleType)],
              ['Vehicle count', String(i.vehicleCount)],
              ['Consignor', String(i.consignor)],
              ['Consignee', String(i.consignee)],
              ['BA used when "Given"', values.baName],
              ['Driver used when "Given"', values.driverName],
              ['GPS device used when "GPS Device"', values.gpsDevice],
              ['Vehicle used when "Given"', vehicleField === 'none' ? `No Vehicle field for ${String(i.service)} (Driver alone is allowed; only the Driver / Licence Validity ULIP check)` : values.vehicle],
              ['GPS options', Object.values(GPS_LABEL).join(' / ')],
            ],
          },
          path.resolve('reports', 'dealer', 'combinations'),
        );
        console.log(`\nCOMBINATION RESULTS (Excel): ${file}`);
        await info.attach('combination-results-excel-path', { body: file, contentType: 'text/plain' }).catch(() => undefined);
      }
    }

    const failed = results.filter((r) => r.status === 'FAIL');
    expect(failed.map((r) => `${r.combo.id} (${describeCombo(r.combo)}): ${r.issues.join(' | ')}`), `${failed.length} of ${results.length} combinations failed`).toEqual([]);
  });
}
