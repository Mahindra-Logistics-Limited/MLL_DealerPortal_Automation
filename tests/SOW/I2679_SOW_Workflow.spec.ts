import { expect, test } from '../../fixtures/auth.fixture';
import { outboundConfig } from '../../config/outbound.config';
import { pendingSowData, sowConfig } from '../../config/sow.config';
import { SowFlow } from '../../pages/flows/SowFlow';
import { labelAllure } from '../../utilities/allureLabels';

/**
 * I2679 - SOW Management on the Dealer Portal (web): the core workflow between the BA and the Operations login.
 *
 * Every test case is INDEPENDENT: it creates its own SOW with the BA login, so any one of them can run alone
 *   npx playwright test --config=playwright.dealer.config.ts tests/SOW -g "TC03"
 * Each login is logged out at the end of its part; on failure the fixture logs out whatever is still open.
 *
 * Setup (.env): SOW_BA_USERNAME / SOW_BA_PASSWORD, and the test data SOW_PLANT, SOW_TRAILER_TYPE, SOW_TRAILER_NUMBER,
 * SOW_DRIVER, SOW_LANE1, SOW_LANE2, SOW_LANE2_EDIT. The Operations login is the OUTBOUND Operations Manager
 * (OUTBOUND_OPERATIONS_MANAGER_*): SOW is an Outbound-only feature (user rule); the Inbound and MLL Operations Managers
 * must not see it (I2679_SOW_Access.spec.ts).
 * While test data is missing the test cases are SKIPPED with the list of missing values.
 *
 * Written while the SOW menu is hidden in QA: captions come from the BRD (config/sow.config.ts); adjust them there.
 */
const TICKET = sowConfig.ticket;
test.use({ scenarioConfig: { ...outboundConfig, scenarioId: `${TICKET}_SOW`, title: `${TICKET} SOW Management` } });

test.describe(`${TICKET} - SOW Management (BA and Operations)`, () => {
  test.describe.configure({ mode: 'default' }); // one after the other: they share the BA and Operations accounts
  test.setTimeout(Number(process.env.SOW_TIMEOUT_MIN ?? 15) * 60_000);

  test.beforeEach(async ({}, info) => {
    info.annotations.push({ type: 'company', description: 'SOW' });
    info.annotations.push({ type: 'reportTitle', description: `SOW-${TICKET} - Workflow` });
    info.annotations.push({ type: 'scenarioId', description: `${TICKET}_${info.title.split(' ')[0]}` });
    info.annotations.push({ type: 'testCaseId', description: TICKET });
    info.annotations.push({ type: 'loggedInAs', description: 'BA + Operations' });
    await labelAllure({ company: 'SOW', flow: `${TICKET} SOW Management`, scenarioId: `${TICKET}_${info.title.split(' ')[0]}`, role: 'BA + Operations' });
    const missing = pendingSowData();
    test.skip(missing.length > 0, `PENDING TEST DATA: ${TICKET} SOW values not supplied in .env: ${missing.join(', ')}`);
  });

  test('TC01 - BA creates an SOW: Pending for BA (Edit/Delete allowed) and visible to Operations', async ({ scenario }) => {
    const f = new SowFlow(scenario);
    const v = f.form.values;
    await f.login('ba');
    await f.createSow();
    await f.expectListed('ba', sowConfig.ui.status.pending, { plant: v.plant, lane1: v.lane1, lane2: v.lane2 });
    await f.expectBaActions(true);
    await f.expectFilters('ba');
    await f.logout('ba');

    await f.login('ops');
    await f.openSow('ops');
    await f.expectListed('ops', sowConfig.ui.status.pending, { plant: v.plant, lane1: v.lane1, lane2: v.lane2 });
    await f.expectFilters('ops');
    await f.expectNoCreate('ops');
    await f.logout('ops');
  });

  test('TC02 - Operations edits an SOW (Plant locked) and saves without approving: stays Pending, BA sees the change', async ({ scenario }) => {
    const f = new SowFlow(scenario);
    await f.login('ba');
    await f.createSow();
    await f.logout('ba');

    await f.login('ops');
    await f.openSow('ops');
    await f.edit('ops', 'save');
    await f.expectListed('ops', sowConfig.ui.status.pending, { lane2: f.form.values.lane2 });
    await f.logout('ops');

    await f.login('ba');
    await f.openSow('ba');
    await f.expectListed('ba', sowConfig.ui.status.pending, { lane2: f.form.values.lane2 });
    await f.expectBaActions(true);
    await f.logout('ba');
  });

  test('TC03 - Operations edits and approves in the same workflow: Approved, BA can no longer edit or delete', async ({ scenario }) => {
    const f = new SowFlow(scenario);
    await f.login('ba');
    await f.createSow();
    await f.logout('ba');

    await f.login('ops');
    await f.openSow('ops');
    await f.edit('ops', 'saveAndApprove');
    await f.expectListed('ops', sowConfig.ui.status.approved, { lane2: f.form.values.lane2 });
    await f.logout('ops');

    await f.login('ba');
    await f.openSow('ba');
    await f.expectListed('ba', sowConfig.ui.status.approved, { lane2: f.form.values.lane2 });
    await f.expectBaActions(false);
    await f.logout('ba');
  });

  test('TC04 - Operations approves an SOW directly from the listing: Approved for both logins', async ({ scenario }) => {
    const f = new SowFlow(scenario);
    await f.login('ba');
    await f.createSow();
    await f.logout('ba');

    await f.login('ops');
    await f.openSow('ops');
    await f.approveFromListing();
    await f.expectListed('ops', sowConfig.ui.status.approved);
    await f.logout('ops');

    await f.login('ba');
    await f.openSow('ba');
    await f.expectListed('ba', sowConfig.ui.status.approved);
    await f.expectBaActions(false);
    await f.logout('ba');
  });

  test('TC05 - Operations rejects an SOW: reason mandatory, shown in Operations Remarks, not shown to BA', async ({ scenario }) => {
    const f = new SowFlow(scenario);
    const reason = sowConfig.rejectReason;
    await f.login('ba');
    await f.createSow();
    await f.logout('ba');

    await f.login('ops');
    await f.openSow('ops');
    await f.reject(reason);
    await f.expectListed('ops', sowConfig.ui.status.rejected, { remarks: reason });
    await f.logout('ops');

    await f.login('ba');
    await f.openSow('ba');
    const row = await f.expectListed('ba', sowConfig.ui.status.rejected);
    await f.step('BA: the rejection reason is NOT shown', async () => {
      expect(Object.values(row).join(' | ').toLowerCase(), 'the rejection reason must not be visible to the BA').not.toContain(reason.toLowerCase());
      const page = f.page('ba').page;
      await expect(page.getByText(reason), 'the rejection reason must not be visible anywhere on the BA page').toHaveCount(0);
    });
    await f.expectBaActions(false);
    await f.logout('ba');
  });

  test('TC06 - BA edits and then deletes own Pending SOW (before the Reporting Date and Time)', async ({ scenario }) => {
    const f = new SowFlow(scenario);
    await f.login('ba');
    await f.createSow();
    await f.expectBaActions(true);
    await f.edit('ba', 'save');
    await f.expectListed('ba', sowConfig.ui.status.pending, { lane2: f.form.values.lane2 });
    await f.deleteAsBa();
    await f.logout('ba');
  });

  test('TC14 - Two BAs each create an SOW: Outbound Operations Manager sees both with every detail, each BA sees only its own', async ({ scenario }) => {
    const ba2Missing = ['SOW_BA2_USERNAME', 'SOW_BA2_PASSWORD'].filter((n) => !process.env[n]?.trim());
    test.skip(ba2Missing.length > 0, `PENDING TEST DATA: second BA login not supplied in .env: ${ba2Missing.join(', ')}`);
    const f = new SowFlow(scenario);
    const pending = sowConfig.ui.status.pending;

    await f.login('ba');
    const id1 = await f.createSow('ba');
    await f.expectVisibility('ba', id1, pending, true, 'own SOW');
    await f.logout('ba');

    await f.login('ba2');
    const id2 = await f.createSow('ba2');
    await f.expectVisibility('ba2', id2, pending, true, 'own SOW');
    await f.expectVisibility('ba2', id1, pending, false, 'created by BA 1');
    await f.logout('ba2');

    await f.login('ba');
    await f.openSow('ba');
    await f.expectVisibility('ba', id2, pending, false, 'created by BA 2');
    await f.logout('ba');

    await f.login('ops');
    await f.openSow('ops');
    await f.expectVisibility('ops', id1, pending, true, 'created by BA 1');
    await f.expectVisibility('ops', id2, pending, true, 'created by BA 2');
    // Every detail stored at creation is shown to the Outbound Operations Manager.
    await f.expectDetails('ops', id1);
    await f.expectDetails('ops', id2);
    await f.logout('ops');
  });
});
