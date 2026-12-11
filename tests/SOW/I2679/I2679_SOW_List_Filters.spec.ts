import { test } from '../../../fixtures/auth.fixture';
import { outboundConfig } from '../../../config/outbound.config';
import { sowDashConfig } from '../../../config/sowDashboard.config';
import { SowDashboardFlow } from '../../../pages/flows/SowDashboardFlow';
import { labelAllure } from '../../../utilities/allureLabels';

/**
 * I2679 - SOW List filters (read only: nothing is created or changed).
 *
 *  1. Reference: the SOW List for This Month, every page read (Next until the last page).
 *  2. Filter bar: Plant, Lane, Status (+ BA for the Operations Manager only); Status options Pending / Approved / Rejected
 *     (+ Expired for a BA only).
 *  2a. Operations Manager: the BA filter must offer every BA of the BA Name column (options are "NAME-CODE"); the BA
 *      filter cases use every BA Name of the month, and the result is checked against the BA Name column.
 *  3. Test data: the filter values used (taken from the SOW List itself) and how many SOWs each has per month.
 *  4. Filter cases (after Reset, the date range and the filters, then Apply; every page of the result is read):
 *       - every filter on its own: every Status option + the most used Plant / Lane / BA / Trailer Number values
 *         (SOW_FILTER_VALUES_PER_FILTER, default 3);
 *       - every combination of 2 or more of Plant, Lane, BA (Operations Manager only), Status, Trailer Number, with the
 *         values of one real SOW (so each combination must find at least that SOW);
 *       - Last Month alone, with each filter, and with every filter together.
 *     The count must equal the reference SOWs that match ALL chosen filters, every row must match, none may be missing.
 *  5. Apply is mandatory: filters chosen without Apply do not change the list, on any page (Next included).
 *  6. Reset (no Apply): the default records again (every page), every filter and the date box cleared.
 *
 * TC20: Operations Manager (Outbound). TC21: BA 1.
 */
const TICKET = sowDashConfig.ticket;
test.use({ scenarioConfig: { ...outboundConfig, scenarioId: `${TICKET}_SOW_LIST_FILTERS`, title: `${TICKET} SOW List filters` } });

test.describe(`${TICKET} - SOW List filters against the full SOW List`, () => {
  test.setTimeout(Number(process.env.SOW_FILTER_TIMEOUT_MIN ?? 90) * 60_000);

  const annotate = async (id: string, who: string) => {
    const info = test.info();
    info.annotations.push({ type: 'company', description: 'SOW' });
    info.annotations.push({ type: 'reportTitle', description: `SOW-${TICKET} - Filters` });
    info.annotations.push({ type: 'scenarioId', description: `${TICKET}_${id}` });
    info.annotations.push({ type: 'testCaseId', description: TICKET });
    info.annotations.push({ type: 'loggedInAs', description: who });
    await labelAllure({ company: 'SOW', flow: `${TICKET} SOW List filters`, scenarioId: `${TICKET}_${id}`, role: who });
  };

  test('TC20 - Operations Manager: SOW List filters (Plant, Lane, BA, Status, Trailer, Date, Reset)', async ({ scenario }) => {
    await annotate('TC20', 'Outbound Operations Manager');
    const f = new SowDashboardFlow(scenario, 'filters');
    try {
      await f.login('ops');
      await f.checkFilters('ops');
      await f.logout('ops');
    } finally {
      await f.attach();
    }
  });

  test('TC21 - BA logins: SOW List filters (Plant, Lane, Status incl. Expired, Trailer, Date, Reset)', async ({ scenario }) => {
    await annotate('TC21', 'BA 1 + BA 2');
    const f = new SowDashboardFlow(scenario, 'filters');
    // BA 1 and BA 2 (when SOW_BA2_* is set), one after the other: each logged in, checked and logged out.
    const bas = (['ba', 'ba2'] as const).filter((who) => who === 'ba' || !!process.env.SOW_BA2_USERNAME?.trim());
    try {
      for (const who of bas) {
        await f.login(who);
        await f.checkFilters(who);
        await f.logout(who);
      }
    } finally {
      await f.attach();
    }
  });
});
