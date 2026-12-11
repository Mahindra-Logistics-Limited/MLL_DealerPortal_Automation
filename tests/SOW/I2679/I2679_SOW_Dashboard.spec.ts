import { test } from '../../../fixtures/auth.fixture';
import { outboundConfig } from '../../../config/outbound.config';
import { sowDashConfig } from '../../../config/sowDashboard.config';
import { SowDashboardFlow, periods } from '../../../pages/flows/SowDashboardFlow';
import { labelAllure } from '../../../utilities/allureLabels';

/**
 * I2679 - SOW Dashboard validated against the SOW List (read only: nothing is created or changed).
 *
 * For each login, for the CURRENT month (the default of both screens) and the PREVIOUS month:
 *  1. SOW List: date range "This Month" / "Last Month" + Apply, then EVERY page is read (Next until the last page).
 *     Rows are counted by SOW Status ("Updated and Approved" = Approved) and by zone (a SOW counts once in each distinct
 *     zone of its Lane 1 / Lane 2). Checks: rows read = "Showing ... of N entries", every Reporting Date in the month,
 *     no Expired rows for the Operations Manager, and (current month) the list without a date = This Month.
 *  2. SOW Dashboard: the month (default = current; previous chosen in the month picker), then
 *     - cards: Total / Waiting / Approved / Rejected (+ Expired for a BA), each count and % = round(count / total x 100);
 *     - Approval status donut: subtitle, centre (approved %), legend "count · %", the drawn arcs;
 *     - zone tiles: "a of n approved", ring % = round(approved / zone SOWs x 100), label On track / At risk / Behind,
 *       "N waiting", Approved / Waiting / Rejected (/ Expired) counts and the bar.
 *  3. Each card's arrow opens the SOW List for that month (and status) with the card's count.
 *
 * TC18: Operations Manager (Outbound) - Expired SOWs are NOT considered.
 * TC19: BA 1 and BA 2 (SOW_BA2_USERNAME, when given) - Expired SOWs ARE considered.
 * Report: one section per login and month with the SOW List counts, the dashboard values, the formulas and PASS / FAILED.
 */
const TICKET = sowDashConfig.ticket;
test.use({ scenarioConfig: { ...outboundConfig, scenarioId: `${TICKET}_SOW_DASHBOARD`, title: `${TICKET} SOW Dashboard` } });

test.describe(`${TICKET} - SOW Dashboard against the SOW List (current and previous month)`, () => {
  test.setTimeout(Number(process.env.SOW_DASH_TIMEOUT_MIN ?? 30) * 60_000);

  const annotate = async (id: string, who: string) => {
    const info = test.info();
    info.annotations.push({ type: 'company', description: 'SOW' });
    info.annotations.push({ type: 'reportTitle', description: `SOW-${TICKET} - Dashboard` });
    info.annotations.push({ type: 'scenarioId', description: `${TICKET}_${id}` });
    info.annotations.push({ type: 'testCaseId', description: TICKET });
    info.annotations.push({ type: 'loggedInAs', description: who });
    await labelAllure({ company: 'SOW', flow: `${TICKET} SOW Dashboard`, scenarioId: `${TICKET}_${id}`, role: who });
  };

  test('TC18 - Operations Manager: Dashboard cards, zones and donut = SOW List (no Expired), current and previous month', async ({ scenario }) => {
    await annotate('TC18', 'Outbound Operations Manager');
    const f = new SowDashboardFlow(scenario, 'dashboard');
    try {
      await f.login('ops');
      for (const p of periods()) await f.checkMonth('ops', p);
      await f.logout('ops');
    } finally {
      await f.attach();
    }
  });

  test('TC19 - BA logins: Dashboard cards, zones and donut = SOW List (with Expired), current and previous month', async ({ scenario }) => {
    await annotate('TC19', 'BA 1 + BA 2');
    const f = new SowDashboardFlow(scenario, 'dashboard');
    const bas = (['ba', 'ba2'] as const).filter((who) => who === 'ba' || !!process.env.SOW_BA2_USERNAME?.trim());
    try {
      for (const who of bas) {
        await f.login(who);
        for (const p of periods()) await f.checkMonth(who, p);
        await f.logout(who);
      }
    } finally {
      await f.attach();
    }
  });
});
