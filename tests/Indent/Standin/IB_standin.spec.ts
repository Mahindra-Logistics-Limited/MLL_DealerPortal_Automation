import { inboundConfig } from '../../../config/inbound.config';
import { expect, test } from '../../../fixtures/auth.fixture';
import { IndentFlow } from '../../../pages/flows/IndentFlow';
import type { ScenarioConfig } from '../../../pages/types/dealer.types';
import { runSequence } from '../../../utilities/sequence';

/**
 * FRAMEWORK SELF-TEST against mock-app/dealer-portal.ts (run with: npm run test:standin).
 * Uses the Inbound business data, plus the menu path the stand-in offers to Operations roles.
 * It proves the framework mechanics only; it says nothing about the real Dealer Portal.
 */
const standIn: ScenarioConfig = {
  ...inboundConfig,
  roles: {
    customer: inboundConfig.roles.customer,
    operationsManager: { menuPath: ['Indent List'], postLoginMarker: 'Indent' },
  },
};

test.use({ scenarioConfig: standIn });

test('STAND-IN ' + inboundConfig.title, async ({ scenario }) => {
  // The stand-in's create form still has the original invented DOM; the page objects now target the REAL portal
  // (buttons + ng-multiselect), so this scenario cannot run against the stand-in until the stand-in is rebuilt.
  test.skip(true, 'stand-in create form no longer matches the real-portal page objects');
  await runSequence(standIn.sequence, new IndentFlow(scenario).handlers(), (title, body) => test.step(title, body));
  expect(scenario.data.indentId).toBeTruthy();
});
