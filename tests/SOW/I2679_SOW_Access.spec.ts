import { expect, test } from '../../fixtures/auth.fixture';
import { inboundConfig } from '../../config/inbound.config';
import { mllConfig } from '../../config/mll.config';
import type { ScenarioConfig } from '../../pages/types/dealer.types';
import { sowConfig } from '../../config/sow.config';
import { labelAllure } from '../../utilities/allureLabels';
import { dismissCookieBanner, waitForLoadingToFinish } from '../../utilities/ui';

/**
 * I2679 - SOW is an OUTBOUND-only feature (user rule, 2026-12-07): the Operations Manager of Inbound and of MLL must
 * NOT see the SOW menu (Dashboard / SOW List / Reports) and must not reach the SOW listing by its address.
 * Read-only: nothing is created. Each login is logged out at the end (and on failure, by the fixture).
 */
const TICKET = sowConfig.ticket;
const companies: [string, ScenarioConfig][] = [
  ['Inbound', inboundConfig],
  ['MLL', mllConfig],
];

for (const [company, config] of companies) {
  test.describe(`${TICKET} - SOW not available to the ${company} Operations Manager`, () => {
    test.use({ scenarioConfig: { ...config, scenarioId: `${TICKET}_SOW_ACCESS_${company.toUpperCase()}`, title: `${TICKET} SOW access` } });

    test(`TC${company === 'Inbound' ? '15' : '16'} - ${company} Operations Manager: no SOW menu and no access to the SOW list`, async ({ scenario }, info) => {
      info.annotations.push({ type: 'company', description: 'SOW' });
      info.annotations.push({ type: 'reportTitle', description: `SOW-${TICKET} - Access` });
      info.annotations.push({ type: 'scenarioId', description: `${TICKET}_TC${company === 'Inbound' ? '15' : '16'}` });
      info.annotations.push({ type: 'testCaseId', description: TICKET });
      info.annotations.push({ type: 'loggedInAs', description: `${company} Operations Manager` });
      await labelAllure({ company: 'SOW', flow: `${TICKET} SOW access`, scenarioId: `${TICKET}_TC${company === 'Inbound' ? '15' : '16'}`, role: `${company} Operations Manager` });

      const s = await scenario.roles.open('operationsManager', config.roles.operationsManager);
      const page = s.page;
      await test.step(`Step 1: ${company} Operations Manager: the side menu has no SOW entry`, async () => {
        await waitForLoadingToFinish(page);
        await dismissCookieBanner(page, false);
        const sowLinks = page.locator('a[href*="/sow/"]');
        const sowGroup = page.locator('nav').getByText(/^\W*SOW\W*$/);
        const shown = [...(await sowLinks.allInnerTexts()), ...(await sowGroup.allInnerTexts())].map((t) => t.replace(/[^\w &]/g, '').trim()).filter(Boolean);
        if (shown.length) scenario.log.fail('operationsManager', `SOW menu is shown to the ${company} Operations Manager: ${shown.join(', ')}`, 'no SOW menu', shown.join(', '));
        else scenario.log.pass('operationsManager', `No SOW menu for the ${company} Operations Manager`);
        expect(shown, `the ${company} Operations Manager must not see the SOW menu (SOW is Outbound only)`).toEqual([]);
      });
      await test.step(`Step 2: ${company} Operations Manager: /sow/list does not show the SOW listing`, async () => {
        await page.goto(new URL('/sow/list', page.url()).href);
        await waitForLoadingToFinish(page);
        await page.waitForTimeout(3_000);
        const table = page.locator('table').filter({ has: page.locator('th').filter({ hasText: /^\s*SOW ID\s*$/i }) });
        const visible = await table.isVisible().catch(() => false);
        if (visible) scenario.log.fail('operationsManager', `The SOW listing opens for the ${company} Operations Manager (${page.url()})`);
        else scenario.log.pass('operationsManager', `SOW listing not available to the ${company} Operations Manager (${page.url()})`);
        expect(visible, `the ${company} Operations Manager must not reach the SOW listing`).toBe(false);
      });
      await scenario.roles.close('operationsManager');
    });
  });
}
