import { expect, test } from '../../fixtures/auth.fixture';
import type { Role, ScenarioConfig } from '../types/dealer.types';
import { findPending } from '../../utilities/pending';
import { runSequence } from '../../utilities/sequence';
import { IndentFlow } from './IndentFlow';
import { labelAllure } from '../../utilities/allureLabels';

export const ROLE_LABEL: Record<Role, string> = { customer: 'Customer', operationsManager: 'Operations Manager' };

/**
 * Registers the two test cases every company (Inbound, Outbound, MLL) has:
 *   1. Customer login          - performs the whole flow
 *   2. Operations Manager login - performs the same flow, with an indent of its own
 * Each is a separate, independent test (own browser session, own data, own logout).
 * While the company's business data is still PENDING the tests are reported as SKIPPED with the reason, never as passed.
 */
export function defineIndentSuite(config: ScenarioConfig): void {
  test.use({ scenarioConfig: config });

  for (const actor of ['customer', 'operationsManager'] as const) {
    test(`${ROLE_LABEL[actor]} - ${config.title}`, async ({ scenario }) => {
      const info = test.info();
      info.annotations.push({ type: 'company', description: config.suite });
      info.annotations.push({ type: 'scenarioId', description: config.scenarioId });
      info.annotations.push({ type: 'loggedInAs', description: ROLE_LABEL[actor] });
      await labelAllure({ company: config.suite, flow: 'Create Indent', scenarioId: config.scenarioId, role: ROLE_LABEL[actor] });

      test.skip(
        config.implementationStatus === 'PENDING_REQUIREMENTS',
        `PENDING TEST DATA: ${config.suite} business data not supplied yet (${findPending(config).length} values marked PENDING in config/${config.suite}.config.ts)`,
      );

      await runSequence(config.sequence, new IndentFlow(scenario, actor).handlers(), (title, body) => test.step(title, body));

      const data = scenario.dataFor(actor);
      expect(data.indentId, 'an Indent ID should have been captured').toBeTruthy();
      scenario.log.pass('n/a', `${ROLE_LABEL[actor]}: Indent ${data.indentId}, LR ${data.lrNumber}, Trip ${data.tripNumber}`);
    });
  }
}
