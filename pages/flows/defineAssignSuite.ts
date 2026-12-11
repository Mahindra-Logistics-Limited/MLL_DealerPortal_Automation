import { expect, test } from '../../fixtures/auth.fixture';
import type { Role, ScenarioConfig } from '../types/dealer.types';
import { runSequence } from '../../utilities/sequence';
import { ROLE_LABEL } from './defineIndentSuite';
import { IndentFlow } from './IndentFlow';
import { labelAllure } from '../../utilities/allureLabels';
import type { AssignDriverBABase } from './AssignDriverBA';
import type { ScenarioContext } from '../../fixtures/auth.fixture';

/**
 * End-to-end tests: Create Indent (the existing flow, unchanged) -> logout -> login as the assigning role ->
 * Assign Driver & BA with the SAME Indent ID. One independent test per creator role (own browser sessions and data,
 * so parallel runs never mix Indent IDs).
 *
 * Assignment-only run (indent already exists): set INDENT_ID (and optionally LR_NUMBER / TRIP_NUMBER); creation is skipped.
 */
export function defineAssignSuite(baseConfig: ScenarioConfig, make: (s: ScenarioContext, creator: Role) => AssignDriverBABase, name: string, testCaseId?: string): void {
  // Assign + Dispatch run long after the indent is created; the portal rejects Dispatch (HTTP 400) once the pickup time has passed,
  // so these tests use a later pickup than the Create Indent tests do (those keep their own, shorter lead).
  const lead = Number(process.env.ASSIGN_PICKUP_LEAD_MINUTES) || 25;
  const config: ScenarioConfig = { ...baseConfig, schedule: { ...baseConfig.schedule, pickupLeadMinutes: Math.max(lead, baseConfig.schedule.pickupLeadMinutes) } };
  test.use({ scenarioConfig: config });

  for (const actor of ['customer', 'operationsManager'] as const) {
    // With a test case id the title reads "<id> - <Role> - <company>"; without one it keeps the original title.
    const title = testCaseId ? `${testCaseId} - ${ROLE_LABEL[actor]} - ${name}` : `${ROLE_LABEL[actor]} - Create Indent and Assign Driver & BA - ${name}`;
    test(title, async ({ scenario }) => {
      const info = test.info();
      info.annotations.push({ type: 'company', description: config.suite });
      const scenarioId = testCaseId ? `${testCaseId}_${name}` : `${name}_AssignDriverBA`;
      info.annotations.push({ type: 'scenarioId', description: scenarioId });
      if (testCaseId) info.annotations.push({ type: 'testCaseId', description: testCaseId });
      info.annotations.push({ type: 'loggedInAs', description: ROLE_LABEL[actor] });
      await labelAllure({ company: config.suite, flow: testCaseId ?? 'Create Indent and Assign Driver & BA', scenarioId, role: ROLE_LABEL[actor] });
      const assign = make(scenario, actor);
      const existing = process.env.INDENT_ID;

      if (existing) {
        const d = scenario.dataFor(actor);
        d.indentId = existing;
        d.lrNumber = process.env.LR_NUMBER || undefined;
        d.tripNumber = process.env.TRIP_NUMBER || undefined;
        scenario.log.info('n/a', `Assignment-only run for existing Indent ${existing}`);
      } else {
        await runSequence(config.sequence, new IndentFlow(scenario, actor).handlers(), (title, body) => test.step(title, body));
        expect(scenario.dataFor(actor).indentId, 'an Indent ID should have been captured').toBeTruthy();
        await scenario.roles.close(actor); // logout of the creating account before the assigning login
      }

      await assign.run(existing ? 1 : config.sequence.length + 1);
      await scenario.publishIdentifiers(actor);
      const d = scenario.dataFor(actor);
      scenario.log.pass('n/a', `${ROLE_LABEL[actor]} -> ${assign.assigner}: Indent ${d.indentId}, LR ${d.lrNumber}, Trip ${d.tripNumber} assigned`);
    });
  }
}
