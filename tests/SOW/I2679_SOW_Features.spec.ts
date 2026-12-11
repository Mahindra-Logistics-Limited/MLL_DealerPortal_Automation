import * as path from 'node:path';
import { expect, test } from '../../fixtures/auth.fixture';
import { outboundConfig } from '../../config/outbound.config';
import { pendingSowData, sowConfig } from '../../config/sow.config';
import { SowFlow } from '../../pages/flows/SowFlow';
import { SowFeaturesPage } from '../../pages/SowFeaturesPage';
import { SowPage } from '../../pages/SowPage';
import { labelAllure } from '../../utilities/allureLabels';
import { fillTemplate, readSheet } from '../../utilities/tableFile';

/**
 * I2679 - SOW Management: the features beyond the core workflow (BRD sections 6-14).
 *   TC07 status counts   TC08 bulk upload + error report   TC09 vehicle tracking   TC10 reports download
 *   TC11 dashboard (overall, zones, colour, month, drill-down)   TC12 audit history   TC13 automatic expiry
 *
 * Every test case is INDEPENDENT (own SOW, own logins, logout at the end and on failure). Run one:
 *   npx playwright test --config=playwright.dealer.config.ts tests/SOW -g "TC09"
 * Same .env setup as I2679_SOW_Workflow.spec.ts. Written while the SOW menu is hidden in QA: the captions come from the BRD
 * (config/sow.config.ts, "ext"); adjust them there after the first run.
 *
 * Not automated here (need data or logins that do not exist yet): a second BA (BA sees only own SOWs), an Operations login
 * WITHOUT the plant (unauthorised plant), the monthly BA Planning upload (template not supplied), the VAHAN call (backend).
 */
const TICKET = sowConfig.ticket;
const ext = sowConfig.ext;
const S = sowConfig.ui.status;
test.use({ scenarioConfig: { ...outboundConfig, scenarioId: `${TICKET}_SOW`, title: `${TICKET} SOW Management` } });

test.describe(`${TICKET} - SOW features (counts, upload, tracking, reports, dashboard, audit, expiry)`, () => {
  test.describe.configure({ mode: 'default' });
  test.setTimeout(Number(process.env.SOW_TIMEOUT_MIN ?? 15) * 60_000);

  test.beforeEach(async ({}, info) => {
    const id = `${TICKET}_${info.title.split(' ')[0]}`;
    info.annotations.push({ type: 'reportTitle', description: `SOW-${TICKET} - Features` });
    info.annotations.push({ type: 'company', description: 'SOW' }, { type: 'scenarioId', description: id }, { type: 'testCaseId', description: TICKET }, { type: 'loggedInAs', description: 'BA + Operations' });
    await labelAllure({ company: 'SOW', flow: `${TICKET} SOW features`, scenarioId: id, role: 'BA + Operations' });
    const missing = pendingSowData();
    test.skip(missing.length > 0, `PENDING TEST DATA: ${TICKET} SOW values not supplied in .env: ${missing.join(', ')}`);
  });

  test('TC07 - Status counts: Pending / Approved / Rejected / Expired match the listing and go up when an SOW is created', async ({ scenario }) => {
    const f = new SowFlow(scenario);
    await f.login('ops');
    await f.openSow('ops');
    const opsBefore = await f.step('Operations: read the status counts', () => new SowFeaturesPage(f.page('ops').page).statusCounts());
    await f.logout('ops');

    await f.login('ba');
    await f.openSow('ba');
    const baBefore = await f.step('BA: read the status counts', () => new SowFeaturesPage(f.page('ba').page).statusCounts());
    await f.createSow();
    await f.openSow('ba');
    const x = new SowFeaturesPage(f.page('ba').page);
    await f.step(`BA: Pending count went up by 1 (was ${baBefore[S.pending]})`, async () => {
      const after = await x.statusCounts();
      expect(after[S.pending], 'BA Pending count after creating an SOW').toBe(baBefore[S.pending] + 1);
    });
    for (const st of Object.values(S)) {
      await f.step(`BA: "${st}" count equals the records listed under ${st}`, async () => {
        const card = (await x.readCard(st)).value;
        await f.page('ba').filterStatus(st);
        expect(await x.listingTotal(), `records listed under ${st}`).toBe(card);
      });
    }
    await f.logout('ba');

    await f.login('ops');
    await f.openSow('ops');
    await f.step(`Operations: Pending count includes the new SOW (was ${opsBefore[S.pending]})`, async () => {
      const after = await new SowFeaturesPage(f.page('ops').page).statusCounts();
      // Other users may create / act on SOWs of the same plants at the same time, so at least +1.
      expect(after[S.pending], 'Operations Pending count').toBeGreaterThanOrEqual(opsBefore[S.pending] + 1);
    });
    await f.logout('ops');
  });

  test('TC08 - Bulk upload: valid row creates a Pending SOW, invalid row is refused and listed in the error report', async ({ scenario }, info) => {
    const f = new SowFlow(scenario);
    const v = f.form.values;
    const trailer = process.env.SOW_UPLOAD_TRAILER_NUMBER?.trim() || v.trailerNumber;
    await f.login('ba');
    const p = await f.openSow('ba');
    const x = new SowFeaturesPage(p.page);
    await p.filterStatus(S.pending);
    const before = await f.idsFor(p, trailer);

    const template = await f.step(`Open "${ext.upload.button}" and download the template`, async () => {
      await x.openUpload();
      const dl = await x.download(x.linkOrButton(ext.upload.templateLink), 'the upload template');
      const file = info.outputPath(dl.suggestedFilename() || 'sow-template.xlsx');
      await dl.saveAs(file);
      return file;
    });
    const upload = await f.step('Fill the template: 1 valid row + 1 row with an invalid Plant', async () => {
      const fld = sowConfig.fields;
      const row = (plant: string) => ({
        [fld.plant.caption]: plant,
        [fld.trailerType.caption]: v.trailerType,
        [fld.trailerNumber.caption]: trailer,
        [fld.driver.caption]: v.driver,
        [fld.lane1.caption]: v.lane1,
        [fld.lane2.caption]: v.lane2,
        [sowConfig.reportingDateCaption]: f.form.reportingDate,
        [sowConfig.reportingTimeCaption]: f.form.reportingTime24,
      });
      const out = info.outputPath(`I2679-upload-${Date.now()}${path.extname(template) || '.xlsx'}`);
      const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9]/g, '');
      const unmatched = await fillTemplate(template, out, [row(v.plant), row(ext.upload.invalidPlant)], (h, k) => norm(h) === norm(k) || norm(h).includes(norm(k)));
      expect(unmatched, 'every SOW field should have a column in the template').toEqual([]);
      await info.attach('uploaded-file', { path: out });
      return out;
    });
    await f.step('Upload the file: summary shows Total 2, Successful 1, Failed 1', async () => {
      await x.uploadFile(upload);
      const sum = await x.uploadSummary();
      scenario.log.info('ba', `Upload summary: ${sum.text}`);
      expect({ total: sum.total, success: sum.success, failed: sum.failed }, 'upload summary').toEqual({ total: 2, success: 1, failed: 1 });
    });
    await f.step(`"${ext.upload.errorReportLink}": only the invalid row, with a reason`, async () => {
      const dl = await x.download(x.linkOrButton(ext.upload.errorReportLink), 'the upload error report');
      const file = info.outputPath(dl.suggestedFilename() || 'sow-upload-errors.xlsx');
      await dl.saveAs(file);
      await info.attach('upload-error-report', { path: file });
      const sheet = await readSheet(file);
      expect(sheet.rows.length, 'failed entries in the error report').toBe(1);
      const line = sheet.rows[0].join(' | ');
      expect(line, 'the failed entry is the row with the invalid Plant').toContain(ext.upload.invalidPlant);
      const reasonCol = sheet.headers.findIndex((h) => /error|reason|remark/i.test(h));
      expect(reasonCol, 'the error report should have an error / reason column').toBeGreaterThanOrEqual(0);
      expect(sheet.rows[0][reasonCol], 'the error reason should be filled').toBeTruthy();
    });
    await x.closeDialog();
    await f.step('The valid row is listed as a new Pending SOW', async () => {
      await p.open();
      await p.filterStatus(S.pending);
      const fresh = (await f.idsFor(p, trailer)).filter((id) => !before.includes(id));
      expect(fresh.length, 'new SOWs created by the upload').toBe(1);
      f.sowId = fresh[0];
      f.note('sowId', f.sowId);
      f.note('action', 'Created by bulk upload');
    });
    await f.logout('ba');
  });

  test('TC09 - Vehicle tracking: location icon opens Current, Destination and Live GPS location', async ({ scenario }) => {
    const f = new SowFlow(scenario);
    await f.login('ba');
    await f.createSow();
    for (const who of ['ba', 'ops'] as const) {
      if (who === 'ops') {
        await f.logout('ba');
        await f.login('ops');
        await f.openSow('ops');
      }
      const p = f.page(who);
      const x = new SowFeaturesPage(p.page);
      await f.step(`${f.label(who)}: click the location icon of SOW ${f.sowId}`, async () => {
        await p.filterStatus(S.pending);
        const icon = p.action(await p.rowFor(f.sowId), ext.tracking.action);
        await expect(icon, 'a location / map icon should be shown against the trailer').toBeVisible();
        await icon.click();
      });
      await f.step('Tracking view: each location is shown, or a "not available" message', async () => {
        const values = await x.trackingValues();
        scenario.log.info(f.role(who), `Tracking: ${JSON.stringify(values)}`);
        for (const label of ext.tracking.labels) {
          expect(values[label], `"${label}" should be shown in the tracking view`).toBeDefined();
          const value = values[label];
          const ok = value.length > 0 && (ext.tracking.unavailableText.test(value) || /\d/.test(value) || /[a-z]{3,}/i.test(value));
          expect(ok, `"${label}" should show a location or a "not available" message (shows "${value}")`).toBe(true);
        }
        const gps = values[ext.tracking.labels[2]] ?? '';
        if (!ext.tracking.unavailableText.test(gps)) expect(gps, 'Live GPS should show coordinates').toMatch(/-?\d{1,3}\.\d+\s*[, ]\s*-?\d{1,3}\.\d+/);
      });
      await x.closeDialog();
    }
    await f.logout('ops');
  });

  test('TC10 - Reports: BA and Operations download the SOW report with the BRD columns and the new SOW', async ({ scenario }, info) => {
    const f = new SowFlow(scenario);
    await f.login('ba');
    await f.createSow();
    for (const who of ['ba', 'ops'] as const) {
      if (who === 'ops') {
        await f.logout('ba');
        await f.login('ops');
      }
      const x = new SowFeaturesPage(f.page(who).page);
      await f.step(`${f.label(who)}: open ${ext.reports.menuPath.join(' > ')} and download the report`, async () => {
        await x.openMenu(ext.reports.menuPath);
        const dl = await x.download(x.linkOrButton(ext.reports.downloadButton), 'the report download');
        const file = info.outputPath(`${who}-${dl.suggestedFilename() || 'sow-report.xlsx'}`);
        await dl.saveAs(file);
        await info.attach(`sow-report-${who}`, { path: file });
        const sheet = await readSheet(file);
        const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9]/g, '');
        const missing = ext.reports.columns.filter((c) => !sheet.headers.some((h) => norm(h).includes(norm(c))));
        expect(missing, 'report columns (BRD 10.1) missing').toEqual([]);
        expect(sheet.rows.some((r) => r.join(' ').includes(f.sowId)), `the report should include SOW ${f.sowId}`).toBe(true);
        scenario.log.pass(f.role(who), `Report: ${sheet.rows.length} row(s), includes SOW ${f.sowId}`);
      });
    }
    await f.logout('ops');
  });

  test('TC11 - Dashboard: overall and zone-wise Planned / Actual / Pending, colour by Pending %, month filter, drill-down', async ({ scenario }) => {
    const f = new SowFlow(scenario);
    const d = ext.dashboard;
    const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    const now = new Date();
    const thisMonth = months[now.getMonth()];
    const lastMonth = months[(now.getMonth() + 11) % 12];
    for (const who of ['ba', 'ops'] as const) {
      await f.login(who);
      const x = new SowFeaturesPage(f.page(who).page);
      await f.step(`${f.label(who)}: open ${d.menuPath.join(' > ')}`, () => x.openMenu(d.menuPath));
      await f.step(`Overall: ${d.metrics.join(' / ')} counts are shown`, async () => {
        for (const m of d.metrics) {
          const c = await x.readCard(m);
          expect(Number.isFinite(c.value), `overall "${m}" should show a number`).toBe(true);
          scenario.log.pass(f.role(who), `Overall ${m}: ${c.value}${c.percent !== undefined ? ` (${c.percent}%)` : ''} ${c.colour}`);
        }
      });
      await f.step(`Pending colour follows the thresholds (< ${d.redBelow}% Red, < ${d.greenFrom}% Yellow, else Green)`, async () => {
        const c = await x.readCard(d.metrics[2]);
        if (c.percent === undefined) {
          scenario.log.warn(f.role(who), 'The Pending card shows no percentage; colour not checked (calculation still to be finalised by Business)');
          return;
        }
        const want = c.percent < d.redBelow ? 'Red' : c.percent < d.greenFrom ? 'Yellow' : 'Green';
        expect(c.colour, `Pending ${c.percent}% should be ${want}`).toBe(want);
      });
      for (const z of d.zones) {
        await f.step(`Zone ${z}: ${d.metrics.join(' / ')}`, async () => {
          const block = x.zone(z);
          await expect(block, `zone "${z}" should be shown`).toBeVisible();
          for (const m of d.metrics) expect(Number.isFinite((await x.readCard(m, block)).value), `${z} "${m}" should show a number`).toBe(true);
        });
      }
      await f.step(`Month filter: ${lastMonth}, then back to ${thisMonth}`, async () => {
        await x.chooseMonth(lastMonth);
        for (const m of d.metrics) expect(Number.isFinite((await x.readCard(m)).value), `"${m}" after choosing ${lastMonth}`).toBe(true);
        await x.chooseMonth(thisMonth);
      });
      await f.step(`Click the overall "${d.metrics[2]}" card: the filtered listing shows the same number of records`, async () => {
        const c = await x.readCard(d.metrics[2]);
        await c.locator.click();
        await expect(new SowPage(x.page).table(), 'clicking a card should open the matching SOW listing').toBeVisible({ timeout: 60_000 });
        expect(await x.listingTotal(), `records listed after clicking "${d.metrics[2]}" (${c.value})`).toBe(c.value);
      });
      await f.logout(who);
    }
  });

  test('TC12 - Audit history: creation, Operations edit (old and new value) and rejection (reason) are recorded', async ({ scenario }) => {
    const f = new SowFlow(scenario);
    const a = ext.audit;
    const oldLane2 = f.form.values.lane2;
    await f.login('ba');
    await f.createSow();
    await f.logout('ba');

    await f.login('ops');
    await f.openSow('ops');
    await f.edit('ops', 'save');
    const newLane2 = f.form.values.lane2;
    await f.reject();
    const p = f.page('ops');
    const x = new SowFeaturesPage(p.page);
    await f.step(`Open "${a.action}" for SOW ${f.sowId}`, async () => {
      await p.filterStatus(S.rejected);
      await p.action(await p.rowFor(f.sowId), a.action).click();
    });
    await f.step('Audit: Created, Edited (Lane 2 old -> new) and Rejected (with reason), each with user and time', async () => {
      const entries = await x.auditEntries();
      scenario.log.info(f.role('ops'), `Audit: ${entries.join(' || ')}`);
      const find = (word: string) => entries.find((e) => new RegExp(`\\b${word}`, 'i').test(e));
      const created = find(a.created);
      const edited = find(a.edited);
      const rejected = find(a.rejected);
      expect(created, 'a "Created" entry').toBeTruthy();
      expect(edited, 'an "Edited" entry').toBeTruthy();
      expect(rejected, 'a "Rejected" entry').toBeTruthy();
      const all = entries.join(' | ').toLowerCase();
      expect(all, 'the edit keeps the previous Lane 2').toContain(oldLane2.toLowerCase());
      expect(all, 'the edit records the new Lane 2').toContain(newLane2.toLowerCase());
      expect(all, 'the rejection reason is recorded').toContain(sowConfig.rejectReason.toLowerCase());
      for (const e of [created!, edited!, rejected!]) expect(e, `"${e}" should carry a date / time`).toMatch(/\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{4}-\d{2}-\d{2}|\d{1,2}:\d{2}/);
    });
    await x.closeDialog();
    await f.logout('ops');
  });

  test('TC13 - Automatic expiry: a Pending SOW becomes Expired after its Reporting Date and Time; no action is allowed', async ({ scenario }) => {
    test.setTimeout((ext.expiryLeadMinutes + ext.expiryWaitMinutes + 15) * 60_000);
    const f = new SowFlow(scenario, sowConfig, ext.expiryLeadMinutes);
    const due = Date.now() + ext.expiryLeadMinutes * 60_000;
    await f.login('ba');
    await f.createSow();
    await f.logout('ba');

    await f.step(`Wait until the Reporting Date and Time (${f.form.reportingDate} ${f.form.reportingTime}) has passed`, async () => {
      const ms = Math.max(0, due - Date.now()) + 60_000;
      await new Promise((r) => setTimeout(r, ms));
    });

    await f.login('ba');
    const p = await f.openSow('ba');
    await f.step(`BA: SOW ${f.sowId} becomes Expired (checked every minute, up to ${ext.expiryWaitMinutes} min)`, async () => {
      const until = Date.now() + ext.expiryWaitMinutes * 60_000;
      for (;;) {
        await p.filterStatus(S.expired);
        if (await p.isListed(f.sowId)) break;
        if (Date.now() > until) throw new Error(`SOW ${f.sowId} was not listed as ${S.expired} within ${ext.expiryWaitMinutes} minutes after its Reporting Date and Time`);
        await p.page.waitForTimeout(60_000);
        await p.page.reload();
        await p.open();
      }
    });
    await f.expectListed('ba', S.expired);
    await f.expectBaActions(false);
    await f.logout('ba');

    await f.login('ops');
    const o = await f.openSow('ops');
    await f.expectListed('ops', S.expired);
    await f.step('Operations: Edit, Approve and Reject are not available on the Expired SOW', async () => {
      const row = await o.rowFor(f.sowId);
      for (const a of [sowConfig.ui.editAction, sowConfig.ui.approveAction, sowConfig.ui.rejectAction]) {
        expect(await o.actionEnabled(row, a), `"${a}" must be disabled or hidden on an Expired SOW`).toBe(false);
      }
    });
    await f.step('Audit: one automatic expiry entry', async () => {
      await o.action(await o.rowFor(f.sowId), ext.audit.action).click();
      const x = new SowFeaturesPage(o.page);
      const expired = (await x.auditEntries()).filter((e) => new RegExp(`\\b${ext.audit.expired}`, 'i').test(e));
      expect(expired.length, 'the expiry is recorded exactly once').toBe(1);
      await x.closeDialog();
    });
    f.note('action', 'Expired automatically');
    await f.logout('ops');
  });
});
