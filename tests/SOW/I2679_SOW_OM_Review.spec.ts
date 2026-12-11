import { test } from '../../fixtures/auth.fixture';
import { outboundConfig } from '../../config/outbound.config';
import { pendingSowData, sowConfig } from '../../config/sow.config';
import { SowFlow } from '../../pages/flows/SowFlow';
import { labelAllure } from '../../utilities/allureLabels';

/**
 * I2679 - Outbound Operations Manager review of BA SOWs (Reject / Approve / Edit and Approve), checked on QA 2026-12-07.
 *
 *  1. BA 1 (SOW_BA_*, Durga Logistics) creates 2 SOWs; BA 2 (SOW_BA2_*, Shri Balaji Roadways) creates 1.
 *     Each SOW's data and BA login is stored (sow-<id>.json, attached to the report).
 *  2. Outbound Operations Manager, menu SOW > SOW List:
 *     - BA 1's first SOW: Reject (X). The "Reject SOW" popup must show SOW ID, Plant, Trailer Number, Lane 1, Lane 2,
 *       Reporting (date + slot) and BA Name; a 500-character reason is entered; Reject SOW -> "Sow rejected successfully",
 *       status Rejected (red), the reason in Remarks.
 *     - BA 1's second SOW: Approve (tick). "Approve SOW?" popup: "SOW <id> (<trailer>) will be approved."; Yes, approve ->
 *       "Sow approved successfully", status Approved (green).
 *     - BA 2's SOW: Edit. The form must show the BA's data; EVERY editable field is changed (Trailer Number + Trailer Type,
 *       Lane 1, Lane 2, Reporting Date, Time Slot, Driver; Plant is locked), old -> new kept; Update ->
 *       "SOW details saved/updated successfully. SOW ID:-<id>", status Updated and Approved (green).
 *     - The SOW List shows all three with their data and new status.
 *  3. Every SOW is validated as the Operations Manager AND as the BA who raised it, twice each: in the SOW List (data
 *     table) and in the SOW Preview opened with the View (eye) icon - final status, every detail, the full rejection
 *     reason (Rejected), the action in the History (Rejected / Approved), and each change old -> new (Updated and
 *     Approved; BA 2 sees the NEW data). Each BA must not see the other BA's SOWs. A step that breaks is recorded as a
 *     failure on that SOW and the run goes on; the status may change late, so the list is reloaded until it does.
 * Each login is logged out at the end of its part; on failure the fixture logs out whatever is still open.
 */
const TICKET = sowConfig.ticket;
test.use({ scenarioConfig: { ...outboundConfig, scenarioId: `${TICKET}_SOW_OM`, title: `${TICKET} SOW Operations Manager review` } });

/**
 * Random reason of exactly `length` characters (letters, digits, single spaces). Never two spaces in a row and never a
 * space at the end: the browser collapses repeated spaces when it shows the text, so the Remarks would not match.
 */
function randomReason(length = 500): string {
  const chars = 'abcdefghijklmnopqrstuvwxyz ABCDEFGHIJKLMNOPQRSTUVWXYZ 0123456789';
  let out = 'Automation I2679 reject: ';
  while (out.length < length) {
    const c = chars[Math.floor(Math.random() * chars.length)];
    if (c === ' ' && (out.endsWith(' ') || out.length === length - 1)) continue;
    out += c;
  }
  return out;
}

test.describe(`${TICKET} - Outbound Operations Manager: Reject / Approve / Edit and Approve`, () => {
  test.setTimeout(Number(process.env.SOW_TIMEOUT_MIN ?? 20) * 60_000);

  test.beforeEach(async ({}, info) => {
    info.annotations.push({ type: 'company', description: 'SOW' });
    info.annotations.push({ type: 'reportTitle', description: `SOW-${TICKET} - SOW Creation, Approval, Rejection, Update and Approval` });
    info.annotations.push({ type: 'scenarioId', description: `${TICKET}_TC17` });
    info.annotations.push({ type: 'testCaseId', description: TICKET });
    info.annotations.push({ type: 'loggedInAs', description: 'BA 1 + BA 2 + Outbound Operations Manager' });
    await labelAllure({ company: 'SOW', flow: `${TICKET} SOW Operations Manager review`, scenarioId: `${TICKET}_TC17`, role: 'BA + Operations Manager' });
    const missing = pendingSowData();
    if (!process.env.SOW_BA2_USERNAME?.trim()) missing.push('SOW_BA2_USERNAME');
    test.skip(missing.length > 0, `PENDING TEST DATA: ${missing.join(', ')}`);
  });

  test('TC17 - 3 SOWs (2 by BA 1, 1 by BA 2): Operations Manager rejects one, approves one, edits and approves one', async ({ scenario }) => {
    const f = new SowFlow(scenario);
    const pending = sowConfig.ui.status.pending;
    const newLane2 = String(sowConfig.fields.lane2.editValue);

    await f.login('ba');
    const toReject = await f.createSow('ba');
    await f.expectVisibility('ba', toReject, pending, true, 'own SOW');
    const toApprove = await f.createSow('ba');
    await f.expectVisibility('ba', toApprove, pending, true, 'own SOW');
    await f.logout('ba');

    await f.login('ba2');
    const toEdit = await f.createSow('ba2');
    await f.expectVisibility('ba2', toEdit, pending, true, 'own SOW');
    await f.logout('ba2');

    // Final status of each SOW. A step that breaks is recorded as a failure on that SOW and the run goes on, so the
    // other actions and every BA validation still happen (user 2026-12-08). The status can change late on QA: the
    // checks reload the listing until it does (SOW_STATUS_WAIT_SEC, default 120 s).
    const finalStatus: Record<string, string> = { [toReject]: 'Rejected', [toApprove]: 'Approved', [toEdit]: 'Updated and Approved' };
    // Each SOW is validated twice per login: in the SOW List (data table) AND in the SOW Preview opened with the View
    // (eye) icon - status, every detail, the rejection reason, and the History (old -> new for the updated SOW).
    const validate = async (who: 'ba' | 'ba2' | 'ops', id: string) => {
      await f.continueAfter(who, id, 'SOW List details', () => f.expectDetails(who, id, finalStatus[id]));
      await f.continueAfter(who, id, 'SOW Preview (View icon)', () => f.expectPreview(who, id));
    };

    await f.login('ops');
    await f.openSow('ops');
    for (const id of [toReject, toApprove, toEdit]) await f.continueAfter('ops', id, 'SOW List details (Pending)', () => f.expectDetails('ops', id));
    await f.continueAfter('ops', toReject, 'Reject', () => f.omReject(toReject, randomReason(500)));
    await f.continueAfter('ops', toApprove, 'Approve', () => f.omApprove(toApprove));
    await f.continueAfter('ops', toEdit, 'Update and Approve', () => f.omEditAndApprove(toEdit, newLane2));
    await f.openSow('ops');
    for (const id of [toReject, toApprove, toEdit]) await validate('ops', id); // Preview of the updated SOW: History old -> new
    await f.logout('ops');

    // BA 1: both own SOWs (rejected with the reason, approved); BA 2's SOW is not listed.
    await f.login('ba');
    await f.openSow('ba');
    for (const id of [toReject, toApprove]) await validate('ba', id);
    await f.continueAfter('ba', toEdit, 'Not listed for BA 1', () => f.expectVisibility('ba', toEdit, '', false, "another BA's SOW"));
    await f.logout('ba');

    // BA 2: own SOW (updated and approved, with the History); BA 1's SOWs are not listed.
    await f.login('ba2');
    await f.openSow('ba2');
    await validate('ba2', toEdit);
    for (const id of [toReject, toApprove]) await f.continueAfter('ba2', id, 'Not listed for BA 2', () => f.expectVisibility('ba2', id, '', false, "another BA's SOW"));
    await f.logout('ba2');

    // Per-SOW result: SOW 1 = Rejected = PASS, SOW 2 = Approved = PASS, SOW 3 = Updated and Approved = PASS | FAILED
    f.logResults();
  });
});
