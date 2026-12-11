import { test } from '../../../fixtures/auth.fixture';
import { inboundConfig } from '../../../config/inbound.config';
import { mllConfig } from '../../../config/mll.config';
import { outboundConfig } from '../../../config/outbound.config';
import { sowAccessConfig } from '../../../config/sowAccess.config';
import { SowAccessFlow } from '../../../pages/flows/SowAccessFlow';
import type { ScenarioConfig } from '../../../pages/types/dealer.types';
import { labelAllure } from '../../../utilities/allureLabels';

/**
 * I2679 - ticket "SOW Menu Access Issue" (2026-12-10). One test per login (TC25 - TC34):
 *   - SOW menu SHOWN (with Dashboard / SOW List / Reports) and the SOW pages open by their address for the Outbound
 *     Operations Manager, every BA, and the Admin / IT OPS logins of Outbound (mapped with ASOB);
 *   - SOW menu HIDDEN and /sow/list, /sow/dashboard, /sow/reports blocked for Admin MLL, IT OPS MLL / Inbound and
 *     Operations Inbound / MLL (Inbound and MLL Operations Manager: TC15 / TC16).
 * Expected values and logins: config/sowAccess.config.ts; credentials in .env only. Read-only. Each login is logged
 * out at the end (and on failure, by the fixture).
 */
const TICKET = sowAccessConfig.ticket;
const SUITES: Record<string, ScenarioConfig> = { outbound: outboundConfig, mll: mllConfig, inbound: inboundConfig };

for (const l of sowAccessConfig.logins) {
  test.describe(`${TICKET} - SOW menu access - ${l.label}`, () => {
    test.use({ scenarioConfig: { ...SUITES[l.suite], scenarioId: `${TICKET}_SOW_MENU_ACCESS_${l.key}`, title: `${TICKET} SOW menu access` } });

    test(`${l.tc} - ${l.label}: SOW menu ${l.sowVisible ? 'shown, SOW pages open' : 'hidden, SOW pages blocked by address'}`, async ({ scenario }, info) => {
      info.annotations.push({ type: 'company', description: 'SOW' });
      info.annotations.push({ type: 'reportTitle', description: `SOW-${TICKET} - Menu Access` });
      info.annotations.push({ type: 'scenarioId', description: `${TICKET}_${l.tc}` });
      info.annotations.push({ type: 'testCaseId', description: TICKET });
      info.annotations.push({ type: 'loggedInAs', description: l.label });
      await labelAllure({ company: 'SOW', flow: `${TICKET} SOW menu access`, scenarioId: `${TICKET}_${l.tc}`, role: l.label });
      const f = new SowAccessFlow(scenario, l);
      try {
        await f.run();
      } finally {
        await f.attach();
      }
    });
  });
}
