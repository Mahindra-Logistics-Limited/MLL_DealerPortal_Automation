import { test } from '../../../fixtures/auth.fixture';
import { outboundConfig } from '../../../config/outbound.config';
import { pendingSowData, sowConfig } from '../../../config/sow.config';
import { SowFlow } from '../../../pages/flows/SowFlow';
import { SowApiFlow, type ApiExpect } from '../../../pages/flows/SowApiFlow';
import { labelAllure } from '../../../utilities/allureLabels';

/**
 * I2679 - BA Edit, Edit / Delete icons after the Operations Manager's action, and the getDetails API (TC35).
 *
 *  1. BA 1 and BA 2 each create 2 SOWs (4 SOWs). While Pending, the BA's Edit and Delete icons are enabled.
 *     Each BA edits ONE of its own SOWs (Lane 1, Lane 2, Reporting Date, Time Slot): the form shows the data entered,
 *     Update -> confirmation, the SOW stays Pending; created -> modified is kept and shown in the report.
 *  2. Operations Manager (Outbound): all 4 Pending with the BA's latest data, Edit enabled. Then
 *       BA 1 edited SOW  -> Update and Approve      BA 1 other SOW -> Reject (500-character reason)
 *       BA 2 edited SOW  -> Approve                 BA 2 other SOW -> Update and Approve
 *     Every SOW validated (SOW List + Preview / History); Edit and Delete icons disabled (or not shown).
 *  3. getDetails API (SOW_API_URL / SOW_API_KEY): each SOW found among all records of its plant and date (no SOW ID in
 *     the response) and every field compared with the latest data; Rejected not returned; old versions not returned;
 *     plant filter / unknown plant / authorisation checks.
 *  4. BA 1 and BA 2: own SOWs with the final status and latest data, Edit and Delete disabled.
 * Each login is logged out at the end of its part; on failure the fixture logs out whatever is still open.
 */
const TICKET = sowConfig.ticket;
test.use({ scenarioConfig: { ...outboundConfig, scenarioId: `${TICKET}_SOW_BA_EDIT_API`, title: `${TICKET} SOW BA Edit, icons and getDetails API` } });

/** Random reason of exactly `length` characters, never two spaces in a row or a space at the end (see TC17). */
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

test.describe(`${TICKET} - BA Edit, Edit / Delete icons, getDetails API`, () => {
  test.setTimeout(Number(process.env.SOW_API_TIMEOUT_MIN ?? 45) * 60_000);

  test.beforeEach(async ({}, info) => {
    info.annotations.push({ type: 'company', description: 'SOW' });
    info.annotations.push({ type: 'reportTitle', description: `SOW-${TICKET} - SOW Creation, BA Edit, Approval, Rejection, Update and Approval, getDetails API` });
    info.annotations.push({ type: 'scenarioId', description: `${TICKET}_TC35` });
    info.annotations.push({ type: 'testCaseId', description: TICKET });
    info.annotations.push({ type: 'loggedInAs', description: 'BA 1 + BA 2 + Outbound Operations Manager + getDetails API' });
    await labelAllure({ company: 'SOW', flow: `${TICKET} SOW BA Edit and getDetails API`, scenarioId: `${TICKET}_TC35`, role: 'BA + Operations Manager + API' });
    const missing = pendingSowData();
    if (!process.env.SOW_BA2_USERNAME?.trim()) missing.push('SOW_BA2_USERNAME');
    test.skip(missing.length > 0, `PENDING TEST DATA: ${missing.join(', ')}`);
  });

  test('TC35 - 2 SOWs per BA, BA edits one each; OM updates/approves/rejects; Edit/Delete disabled; getDetails API has the latest data', async ({ scenario }) => {
    // Reporting time ~3 h ahead, so no Pending SOW expires during the run.
    const f = new SowFlow(scenario, sowConfig, Number(process.env.SOW_API_LEAD_MIN ?? 180));
    const api = new SowApiFlow(scenario, f);
    const pending = sowConfig.ui.status.pending;
    const newLane2 = String(sowConfig.fields.lane2.editValue);

    // 1. Each BA: 2 SOWs, icons enabled, edit one.
    const ids: Record<'ba' | 'ba2', string[]> = { ba: [], ba2: [] };
    for (const by of ['ba', 'ba2'] as const) {
      await f.login(by);
      for (let i = 0; i < 2; i++) {
        // BA 2's first SOW: the BA replaces the Trailer Type the portal suggests for the trailer with another type.
        const id = await f.createSow(by, { changeTrailerType: by === 'ba2' && i === 0 });
        ids[by].push(id);
        await f.continueAfter(by, id, 'Listed for the BA', () => f.expectVisibility(by, id, pending, true, 'own SOW'));
        await f.continueAfter(by, id, 'Edit / Delete enabled while Pending', () => f.expectRowActions(by, id, true));
      }
      const edited = ids[by][0];
      await f.continueAfter(by, edited, 'BA Edit', () => f.baEdit(by, edited));
      await f.continueAfter(by, edited, 'SOW List after the BA edit', () => f.expectDetails(by, edited, pending));
      await f.continueAfter(by, edited, 'Preview after the BA edit', () => f.expectPreview(by, edited));
      await f.continueAfter(by, edited, 'Edit / Delete still enabled after the BA edit', () => f.expectRowActions(by, edited, true));
      await f.logout(by);
    }
    const [a1, a2] = ids.ba;
    const [b1, b2] = ids.ba2;
    const plan: Record<string, ApiExpect> = { [a1]: 'Updated and Approved', [a2]: 'Rejected', [b1]: 'Approved', [b2]: 'Updated and Approved' };
    for (const [id, st] of Object.entries(plan)) {
      f.created[id].scenario = st === 'Rejected' ? 'Reject' : st === 'Approved' ? 'Approve' : 'Update and Approve';
      f.created[id].expectedStatus = st;
    }
    const all = [a1, a2, b1, b2];

    // 2. Operations Manager.
    await f.login('ops');
    await f.openSow('ops');
    for (const id of all) {
      await f.continueAfter('ops', id, 'SOW List (Pending, BA latest data)', () => f.expectDetails('ops', id, pending));
      await f.continueAfter('ops', id, 'Edit enabled while Pending', () => f.expectRowActions('ops', id, true));
    }
    await f.continueAfter('ops', a1, 'Update and Approve', () => f.omEditAndApprove(a1, newLane2));
    // Negative cases of the Reject popup first (empty, spaces, > 500 characters); then the real 500-character Reject.
    let doReject = true;
    await f.continueAfter('ops', a2, 'Reject - negative cases', async () => {
      doReject = await f.omRejectNegatives(a2);
    });
    if (doReject) await f.continueAfter('ops', a2, 'Reject', () => f.omReject(a2, randomReason(500)));
    await f.continueAfter('ops', b1, 'Approve', () => f.omApprove(b1));
    await f.continueAfter('ops', b2, 'Update and Approve', () => f.omEditAndApprove(b2, newLane2));
    await f.openSow('ops');
    for (const id of all) {
      await f.continueAfter('ops', id, 'SOW List details', () => f.expectDetails('ops', id, plan[id]));
      await f.continueAfter('ops', id, 'SOW Preview (View icon)', () => f.expectPreview('ops', id));
      await f.continueAfter('ops', id, 'Edit / Delete disabled after the action', () => f.expectRowActions('ops', id, false));
    }
    // Negative: the Edit address opened directly for a closed SOW.
    for (const id of all) await f.continueAfter('ops', id, 'Edit address blocked', () => f.expectEditBlocked('ops', id, `${plan[id]} SOW`));

    // 3. getDetails API (zones read from the Operations Manager SOW List, still open).
    await test.step('getDetails API: my data for the Approved and Updated and Approved SOWs', async () => {
      try {
        await api.validate(plan);
      } finally {
        await api.attach();
      }
    });
    await f.logout('ops');

    // 4. Each BA: own SOWs with the final status, icons disabled.
    for (const by of ['ba', 'ba2'] as const) {
      await f.login(by);
      await f.openSow(by);
      for (const id of ids[by]) {
        await f.continueAfter(by, id, 'SOW List details', () => f.expectDetails(by, id, plan[id]));
        await f.continueAfter(by, id, 'SOW Preview (View icon)', () => f.expectPreview(by, id));
        await f.continueAfter(by, id, 'Edit / Delete disabled after the action', () => f.expectRowActions(by, id, false));
        await f.continueAfter(by, id, 'Edit address blocked', () => f.expectEditBlocked(by, id, `own ${plan[id]} SOW`));
      }
      // Negative: another BA's SOW by its Edit address.
      const other = ids[by === 'ba' ? 'ba2' : 'ba'][0];
      await f.continueAfter(by, other, "Other BA's Edit address blocked", () => f.expectEditBlocked(by, other, "another BA's SOW"));
      await f.logout(by);
    }

    await f.attachNegatives(api.negatives);
    f.logResults();
  });
});
