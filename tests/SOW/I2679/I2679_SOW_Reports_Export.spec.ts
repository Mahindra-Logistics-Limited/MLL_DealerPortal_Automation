import { test } from '../../../fixtures/auth.fixture';
import { outboundConfig } from '../../../config/outbound.config';
import { sowUploadConfig } from '../../../config/sowUpload.config';
import { periods } from '../../../pages/flows/SowDashboardFlow';
import { SowReportsFlow } from '../../../pages/flows/SowReportsFlow';
import { labelAllure } from '../../../utilities/allureLabels';

/**
 * I2679 - SOW > Reports: Export SOW report (read only: nothing is created or changed).
 *
 * TC24 - Outbound Operations Manager. For the current month and the previous month:
 *   1. SOW List of the same dates, every page (source of truth).
 *   2. Reports: Reporting dates set to the month; "<N> SOWs found for these dates" = SOW List count; Export Excel (.xlsx).
 *   3. Excel: number of columns announced on the screen, one row per SOW (no SOW missing, extra or twice), every row
 *      inside the dates, no Expired SOW, newest first, SOWs by status = SOW List.
 *   4. Every SOW: each column the Excel shares with the SOW List holds the same value.
 *   Then dates without SOWs (a year ahead): 0 found, Export disabled or a file without rows.
 *
 * TC36 - BA logins (BA 1, and BA 2 when SOW_BA2_USERNAME is set): the same checks against the BA's OWN SOW List.
 *   For a BA, Expired SOWs ARE listed and exported, and only the BA's own SOWs may be in the file (a SOW of another BA
 *   shows up as an extra row that is not in the BA's SOW List).
 */
const TICKET = sowUploadConfig.ticket;
test.use({ scenarioConfig: { ...outboundConfig, scenarioId: `${TICKET}_SOW_REPORTS`, title: `${TICKET} SOW Reports export` } });

test.describe(`${TICKET} - SOW Reports: Export Excel against the SOW List`, () => {
  test.setTimeout(Number(process.env.SOW_DASH_TIMEOUT_MIN ?? 30) * 60_000);

  test('TC24 - Operations Manager: Export SOW report (current and previous month, and dates without SOWs)', async ({ scenario }) => {
    const info = test.info();
    info.annotations.push({ type: 'company', description: 'SOW' });
    info.annotations.push({ type: 'reportTitle', description: `SOW-${TICKET} - Reports Export` });
    info.annotations.push({ type: 'scenarioId', description: `${TICKET}_TC24` });
    info.annotations.push({ type: 'testCaseId', description: TICKET });
    info.annotations.push({ type: 'loggedInAs', description: 'Outbound Operations Manager' });
    await labelAllure({ company: 'SOW', flow: `${TICKET} SOW Reports export`, scenarioId: `${TICKET}_TC24`, role: 'Outbound Operations Manager' });
    const f = new SowReportsFlow(scenario);
    try {
      await f.login('ops');
      for (const p of periods()) await f.checkMonth('ops', p);
      await f.checkEmpty('ops');
      await f.logout('ops');
    } finally {
      await f.attach();
    }
  });

  test('TC36 - BA logins: Export SOW report (current and previous month, and dates without SOWs)', async ({ scenario }) => {
    const info = test.info();
    const bas = (['ba', 'ba2'] as const).filter((b) => b === 'ba' || !!process.env.SOW_BA2_USERNAME?.trim());
    const names = bas.map((b) => (b === 'ba' ? 'BA 1' : 'BA 2')).join(' + ');
    info.annotations.push({ type: 'company', description: 'SOW' });
    info.annotations.push({ type: 'reportTitle', description: `SOW-${TICKET} - Reports Export (BA)` });
    info.annotations.push({ type: 'scenarioId', description: `${TICKET}_TC36` });
    info.annotations.push({ type: 'testCaseId', description: TICKET });
    info.annotations.push({ type: 'loggedInAs', description: names });
    await labelAllure({ company: 'SOW', flow: `${TICKET} SOW Reports export`, scenarioId: `${TICKET}_TC36`, role: names });
    const f = new SowReportsFlow(scenario);
    try {
      for (const by of bas) {
        await f.login(by);
        for (const p of periods()) await f.checkMonth(by, p);
        await f.checkEmpty(by);
        await f.logout(by);
      }
    } finally {
      await f.attach();
    }
  });
});
