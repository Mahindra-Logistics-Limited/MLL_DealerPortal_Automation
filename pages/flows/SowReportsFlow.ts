import * as fs from 'node:fs';
import { expect, test } from '../../fixtures/auth.fixture';
import type { ScenarioContext } from '../../fixtures/auth.fixture';
import { sowDashConfig, type DashWho } from '../../config/sowDashboard.config';
import { sowUploadConfig } from '../../config/sowUpload.config';
import { isoDate, readSheet, type SheetRead } from '../../utilities/sowExcel';
import type { DashReport, DashRow, DashSection } from '../../utilities/report/sowDashboardHtml';
import { SowListReaderPage, type SowListRead, type SowListRow } from '../SowListReaderPage';
import { SowReportsPage, fmt, sameRange } from '../SowReportsPage';
import { sameSlot, slotMinutes } from '../SowPage';
import { SowFlow } from './SowFlow';
import { periods, type Period } from './SowDashboardFlow';

const norm = (t: string) => (t ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
/** Status as the export shows it: "Updated and Approved" is exported as "Approved" (same as the dashboard and reports). */
const exportStatus = (s: string) => (/updated\s*(and|&)\s*approved/i.test(s) ? 'Approved' : s);
const short = (l: string[], n = 10) => (l.length ? l.slice(0, n).join(', ') + (l.length > n ? ` (+${l.length - n} more)` : '') : '-');
type Field = keyof typeof sowUploadConfig.reports.match;

/**
 * I2679 - SOW > Reports: Export SOW report (TC24, Operations Manager). For the current and the previous month the
 * Reporting dates are set, "<N> SOWs found" and the exported Excel are compared with the SOW List of the same login and
 * dates (every page): count, every SOW ID, every column the two have in common, date range, no Expired for the
 * Operations Manager, newest first, and the number of columns announced on the screen. A month with no SOW is checked too.
 */
export class SowReportsFlow {
  readonly sow: SowFlow;
  readonly report: DashReport;
  private n = 0;
  private readonly cfg = sowUploadConfig.reports;
  private lastPage?: import('@playwright/test').Page;

  constructor(private readonly s: ScenarioContext) {
    this.sow = new SowFlow(s);
    this.report = {
      kind: 'export',
      title: 'SOW Reports: Export Excel validated against the SOW List',
      rules: [
        'Source of truth: the SOW List of the same login, date range "This Month" (current month) or "Last Month" (previous month), read page by page (Next until the last page). The month is the Reporting Date.',
        'Reports: the Reporting dates are set to the same month; "<N> SOWs found for these dates" must equal the SOW List count, and Export Excel must give an .xlsx with exactly those SOWs.',
        'Excel: one row per SOW, the number of columns announced on the screen (".xlsx · 17 columns"), every row dated inside the range, newest first.',
        'Each column the Excel shares with the SOW List (Plant, Lanes, Zones, Reporting Date and Slot, Trailer Type and Number, BA Name, Status, Remarks) must hold the same value for every SOW. "Updated and Approved" stays "Updated and Approved".',
        'Operations Manager (and IT / Operations): Expired SOWs are not listed and not exported.',
        'A month without SOWs: "0 SOWs found", and Export gives no file (button disabled) or a file without rows.',
      ],
      sections: [],
    };
  }

  step<T>(title: string, body: () => Promise<T>): Promise<T> {
    return test.step(`Step ${++this.n}: ${title}`, body);
  }

  async login(who: DashWho): Promise<void> {
    await this.sow.login(who);
    this.lastPage = this.sow.page(who).page;
  }

  async logout(who: DashWho): Promise<void> {
    await this.sow.logout(who);
  }

  async attach(): Promise<void> {
    const file = test.info().outputPath('sow-reports-export.json');
    fs.writeFileSync(file, JSON.stringify(this.report, null, 2));
    await test.info().attach('SOW Reports Export report', { path: file, contentType: 'application/json' });
  }

  private close(sec: DashSection, who: DashWho): void {
    this.report.sections.push(sec);
    const failed = sec.tables.filter((t) => !t.info).flatMap((t) => t.rows.filter((r) => !r.ok).map((r) => `${t.title}: ${r.why ?? r.cells.join(' | ')}`));
    for (const f of failed) this.s.log.fail(this.sow.role(who), `${sec.login} - ${sec.month}: ${f}`);
    expect.soft(failed, `${sec.login} - ${sec.month}: every check should pass`).toEqual([]);
  }

  private async guard(sec: DashSection, what: string, run: () => Promise<void>): Promise<void> {
    try {
      await run();
    } catch (e) {
      const text = e instanceof Error ? e.message : String(e);
      const first = text.split('\n').find((l) => l.trim())?.trim() ?? 'error';
      const waiting = /waiting for (.+)/.exec(text)?.[1]?.trim();
      const msg = waiting ? `${first} (waiting for ${waiting})` : first;
      sec.tables.push({ title: `${what} - could not be completed`, columns: ['Error'], rows: [{ cells: [msg], ok: false, why: `${what} stopped: ${msg}` }] });
      const page = this.lastPage;
      if (page) {
        const shot = await page.screenshot({ fullPage: true }).catch(() => undefined);
        if (shot) await test.info().attach(`${what} - screenshot where it stopped`, { body: shot, contentType: 'image/png' }).catch(() => undefined);
        await page.keyboard.press('Escape').catch(() => undefined);
      }
    }
  }

  private label(who: DashWho): string {
    return who === 'ops' ? this.sow.label('ops') : who === 'ba2' ? 'BA 2' : 'BA 1';
  }

  /** The SOW List of the login for the month, every page. */
  private async listFor(who: DashWho, p: Period): Promise<SowListRead> {
    const l = new SowListReaderPage(this.sow.page(who).page, sowDashConfig);
    await l.open();
    await l.resetFilters();
    await l.chooseRange(p.kind === 'current' ? sowDashConfig.dateRanges.current : sowDashConfig.dateRanges.previous);
    await l.applyFilters();
    const read = await l.readAll();
    await l.resetFilters();
    return read;
  }

  /** Header of the Excel for each compared field (by its text), and the headers matching none. */
  private columns(read: SheetRead): { map: Partial<Record<Field, string>>; other: string[] } {
    const map: Partial<Record<Field, string>> = {};
    for (const [f, re] of Object.entries(this.cfg.match) as [Field, RegExp][]) {
      // Lane 1 / Zone 1 must not be taken for Lane 2 / Zone 2 and the like: first header matching, not used yet.
      const h = read.headers.find((x) => re.test(x) && !Object.values(map).includes(x));
      if (h) map[f] = h;
    }
    return { map, other: read.headers.filter((h) => !Object.values(map).includes(h)) };
  }

  /** Compares one Excel row with the SOW List row of the same SOW ID: the differences. */
  private diff(x: Record<string, string>, r: SowListRow, map: Partial<Record<Field, string>>): string[] {
    const out: string[] = [];
    const v = (f: Field) => (map[f] ? x[map[f]!] ?? '' : undefined);
    const same = (f: Field, want: string, ok: (shown: string) => boolean) => {
      const shown = v(f);
      if (shown === undefined) return;
      if (!ok(shown)) out.push(`${map[f]}: Excel "${shown}", SOW List "${want}"`);
    };
    const contains = (a: string, b: string) => norm(a) === norm(b) || norm(a).includes(norm(b)) || norm(b).includes(norm(a));
    same('plant', r.plant, (s) => contains(s, r.plant.replace(/\s*\(.*\)\s*$/, '')));
    same('lane1', r.lane1, (s) => contains(s, r.lane1));
    same('zone1', r.zone1, (s) => contains(s, r.zone1));
    same('lane2', r.lane2, (s) => contains(s, r.lane2));
    same('zone2', r.zone2, (s) => contains(s, r.zone2));
    same('reportingDate', r.reportingDate, (s) => isoDate(s) === r.reportingDate);
    // The slot may be its own column or part of the reporting date column.
    const slotText = v('slot') ?? v('reportingDate');
    if (slotText !== undefined && slotMinutes(slotText.replace(/^\s*\d{1,2}[-/.]\d{1,2}[-/.]\d{4}\s*/, '')).length === 2 && !sameSlot(slotText.replace(/^\s*\d{1,2}[-/.]\d{1,2}[-/.]\d{4}\s*/, ''), r.reporting)) {
      out.push(`${map.slot ?? map.reportingDate}: Excel "${slotText}", SOW List "${r.reporting}"`);
    }
    same('trailerType', r.trailerType, (s) => norm(s) === norm(r.trailerType));
    same('trailerNumber', r.trailerNumber, (s) => norm(s).replace(/\s/g, '') === norm(r.trailerNumber).replace(/\s/g, ''));
    same('baName', r.baName, (s) => norm(s) === norm(r.baName));
    // Reports count "Updated and Approved" as Approved (user 2026-12-09).
    same('status', r.status, (s) => norm(s) === norm(exportStatus(r.status)));
    const blank = (t: string) => !norm(t).replace(/^-+$/, '');
    same('remarks', r.remarks, (s) => norm(s) === norm(r.remarks) || (blank(s) && blank(r.remarks)));
    return out;
  }

  /** One month: Reports count + Export vs the SOW List. */
  async checkMonth(who: DashWho, p: Period): Promise<void> {
    const kind = who === 'ops' ? 'ops' : 'ba';
    const sec: DashSection = { title: `${this.label(who)} - Export SOW report, ${p.name}`, login: this.label(who), period: `${p.kind === 'current' ? 'Current month' : 'Previous month'}: ${p.name}`, month: p.name, tables: [] };
    let list: SowListRead | undefined;
    await this.step(`${sec.login}: SOW List for ${p.name} - every page`, () =>
      this.guard(sec, 'SOW List', async () => {
        list = await this.listFor(who, p);
        const byStatus = new Map<string, number>();
        for (const r of list.rows) byStatus.set(r.status, (byStatus.get(r.status) ?? 0) + 1);
        sec.tables.push({
          title: '1. SOW List (source data)',
          formula: `SOW List, date range "${p.kind === 'current' ? sowDashConfig.dateRanges.current : sowDashConfig.dateRanges.previous}" (${fmt(p.from)} - ${fmt(p.to)}), ${list.pages} page(s) read.`,
          columns: ['SOW Status', 'SOWs'],
          rows: [...[...byStatus.entries()].map(([st, n]) => ({ cells: [st, String(n)], ok: kind !== 'ops' || !/expired/i.test(st), why: `${n} Expired SOW(s) listed for the Operations Manager` })), { cells: ['Total (rows read)', `${list.rows.length} (footer ${list.total})`], ok: list.rows.length === list.total && !list.problems.length, why: `rows read ${list.rows.length}, footer ${list.total}${list.problems.length ? `; ${list.problems.join('; ')}` : ''}` }],
        });
      }),
    );
    if (!list) return this.close(sec, who);
    const ref = list;

    const rp = new SowReportsPage(this.sow.page(who).page);
    let found: { text: string; count?: number } = { text: '' };
    let caption: { text: string; columns?: number } = { text: '' };
    let exp: { file?: string; name?: string; enabled: boolean; sec?: number } = { enabled: false };
    await this.step(`${sec.login}: SOW > Reports, Reporting dates ${fmt(p.from)} - ${fmt(p.to)}, Export Excel`, () =>
      this.guard(sec, 'Reports', async () => {
        await rp.open();
        const how = await rp.setRange(p.from, p.to, p.kind === 'current' ? sowDashConfig.dateRanges.current : sowDashConfig.dateRanges.previous);
        const shown = await rp.dateText();
        found = await rp.found();
        caption = await rp.caption();
        exp = await rp.export(test.info().outputPath('downloads'));
        if (exp.file) await test.info().attach(`SOW report export - ${p.name}`, { path: exp.file, contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
        sec.tables.push({
          title: '2. Reports screen',
          formula: `Reporting dates set by ${how}.`,
          columns: ['What', 'Expected', 'Shown'],
          rows: [
            { cells: ['Reporting dates', `${fmt(p.from)} - ${fmt(p.to)}`, shown || '(empty)'], ok: sameRange(shown, p.from, p.to), why: `Reporting dates "${shown}", expected ${fmt(p.from)} - ${fmt(p.to)}` },
            { cells: ['Dates sent to the server', `${p.from} to ${p.to}`, rp.sent || '(no request seen)'], ok: rp.sent === `${p.from} to ${p.to}`, why: `the portal asked the server for ${rp.sent || 'nothing'} although the Reporting dates show ${shown}` },
            { cells: ['SOWs found for these dates', `${ref.rows.length} (SOW List)`, found.text || '(not shown)'], ok: found.count === ref.rows.length, why: `"${found.text}", the SOW List has ${ref.rows.length}` },
            { cells: ['Export Excel', 'downloads an .xlsx', exp.file ? `${exp.name} (${exp.sec} s)` : exp.enabled ? 'nothing downloaded' : 'button disabled'], ok: !!exp.file && /\.xlsx$/i.test(exp.name ?? ''), why: `Export Excel: ${exp.file ? exp.name : exp.enabled ? 'no download' : 'disabled'}` },
          ],
        });
      }),
    );
    if (!exp.file) return this.close(sec, who);

    await this.step(`${sec.login}: Excel of ${p.name} against the SOW List`, () =>
      this.guard(sec, 'Excel', async () => {
        const x = await readSheet(exp.file!);
        const { map, other } = this.columns(x);
        const idCol = map.sowId;
        const rows = x.rows;
        const ids = rows.map((r) => (idCol ? r.values[idCol] : '').trim());
        const listIds = new Set(ref.rows.map((r) => r.sowId));
        const missing = [...listIds].filter((i) => !ids.includes(i));
        const extra = ids.filter((i) => !listIds.has(i));
        const dup = ids.filter((i, k) => ids.indexOf(i) !== k);
        const out = map.reportingDate ? rows.filter((r) => { const d = isoDate(r.values[map.reportingDate!] ?? ''); return !(d >= p.from && d <= p.to); }) : [];
        const expired = map.status ? rows.filter((r) => /expired/i.test(r.values[map.status!] ?? '')) : [];
        // Newest first.
        const key = (r: { values: Record<string, string> }) => (this.cfg.newestFirstBy === 'reportingDate' && map.reportingDate ? `${isoDate(r.values[map.reportingDate] ?? '')} ${(slotMinutes(r.values[map.slot ?? ''] ?? '')[0] ?? 0).toString().padStart(4, '0')}` : String(Number(r.values[idCol ?? ''] ?? 0)).padStart(12, '0'));
        const unsorted = rows.findIndex((r, i) => i > 0 && key(r) > key(rows[i - 1]));
        sec.tables.push({
          title: '3. Excel file',
          formula: `${exp.name}: sheet "${x.sheet}". Columns compared with the SOW List: ${Object.entries(map).map(([f, h]) => `${h} (${f})`).join(', ')}. Other columns (shown only): ${other.join(', ') || '-'}.`,
          columns: ['What', 'Expected', 'Shown'],
          rows: [
            { cells: ['Columns', caption.columns ? `${caption.columns} (screen: "${caption.text}")` : '(not announced)', `${x.headers.length}: ${x.headers.join(', ')}`], ok: !caption.columns || caption.columns === x.headers.length, why: `${x.headers.length} columns in the Excel, the screen says ${caption.columns}` },
            { cells: ['SOW ID column', 'present', idCol ?? '(missing)'], ok: !!idCol, why: `no SOW ID column (${x.headers.join(', ')})` },
            { cells: ['Rows', `${ref.rows.length} (SOW List) = ${found.count ?? '-'} (SOWs found)`, String(rows.length)], ok: rows.length === ref.rows.length && rows.length === found.count, why: `${rows.length} rows in the Excel, SOW List ${ref.rows.length}, SOWs found ${found.count}` },
            { cells: ['SOWs of the SOW List missing in the Excel', '-', short(missing)], ok: !missing.length, why: `missing in the Excel: ${short(missing)}` },
            { cells: ['SOWs in the Excel not in the SOW List', '-', short(extra)], ok: !extra.length, why: `in the Excel but not in the SOW List: ${short(extra)}` },
            { cells: ['SOWs exported twice', '-', short(dup)], ok: !dup.length, why: `exported twice: ${short(dup)}` },
            { cells: ['Rows outside the Reporting dates', `${fmt(p.from)} - ${fmt(p.to)}`, short(out.map((r) => `${r.values[idCol ?? ''] ?? `row ${r.excelRow}`} (${r.values[map.reportingDate ?? ''] ?? ''})`))], ok: !out.length, why: `rows outside the dates: ${short(out.map((r) => r.values[idCol ?? ''] ?? String(r.excelRow)))}` },
            ...(kind === 'ops' ? [{ cells: ['Expired SOWs (Operations Manager)', 'none', short(expired.map((r) => r.values[idCol ?? ''] ?? String(r.excelRow)))], ok: !expired.length, why: `Expired SOWs exported for the Operations Manager: ${short(expired.map((r) => r.values[idCol ?? ''] ?? ''))}` }] : []),
            { cells: ['Newest first', `by ${this.cfg.newestFirstBy === 'sowId' ? 'SOW ID, descending' : 'Reporting Date and Slot, descending'}`, unsorted < 0 ? 'in order' : `out of order at Excel row ${rows[unsorted].excelRow} (${key(rows[unsorted - 1])} then ${key(rows[unsorted])})`], ok: unsorted < 0, why: `not newest first at Excel row ${unsorted >= 0 ? rows[unsorted].excelRow : '-'}` },
          ],
        });
        // Status counts.
        const st = new Map<string, [number, number]>();
        for (const r of ref.rows) { const k = exportStatus(r.status); st.set(k, [(st.get(k)?.[0] ?? 0) + 1, st.get(k)?.[1] ?? 0]); }
        const updated = ref.rows.filter((r) => exportStatus(r.status) !== r.status).length;
        if (map.status) for (const r of rows) { const s = r.values[map.status] ?? ''; st.set(s, [st.get(s)?.[0] ?? 0, (st.get(s)?.[1] ?? 0) + 1]); }
        sec.tables.push({
          title: '4. SOWs by status',
          formula: `Each status: SOWs in the SOW List and rows in the Excel. Approved includes "Updated and Approved" (${updated} in the SOW List), as in the dashboard and reports.`,
          columns: ['SOW Status', 'SOW List', 'Excel'],
          rows: [...st.entries()].map(([s, [a, b]]) => ({ cells: [s || '(empty)', String(a), map.status ? String(b) : '(no Status column)'], ok: !map.status || a === b, why: `${s}: SOW List ${a}, Excel ${b}` })),
        });
        // Every SOW: every common column.
        const byId = new Map(ref.rows.map((r) => [r.sowId, r] as const));
        const perSow: DashRow[] = rows.map((r) => {
          const id = r.values[idCol ?? ''] ?? '';
          const l = byId.get(id);
          if (!l) return { cells: [id || `row ${r.excelRow}`, String(r.excelRow), '-', 'not in the SOW List'], ok: false, why: `SOW ${id} (Excel row ${r.excelRow}) is not in the SOW List` };
          const d = this.diff(r.values, l, map);
          return { cells: [id, String(r.excelRow), `${l.plant} · ${l.lane1} -> ${l.lane2} · ${l.reporting} · ${l.trailerNumber} · ${l.baName} · ${l.status}`, d.length ? d.join(' | ') : `all ${Object.keys(map).length - 1} columns match`], ok: !d.length, why: `SOW ${id}: ${d.join(' | ')}` };
        });
        sec.tables.push({ title: '5. Every SOW: Excel against the SOW List', formula: 'Each Excel row is compared with the SOW List row of the same SOW ID, column by column.', columns: ['SOW ID', 'Excel row', 'SOW List (Plant · Lanes · Reporting · Trailer · BA · Status)', 'Differences'], rows: perSow });
      }),
    );
    this.close(sec, who);
  }

  /** A month with no SOW (a year ahead): 0 found, no export or an empty one. */
  async checkEmpty(who: DashWho): Promise<void> {
    const now = periods()[0];
    const y = now.year + 1;
    const mm = String(now.month).padStart(2, '0');
    const last = new Date(Date.UTC(y, now.month, 0)).getUTCDate();
    const from = `${y}-${mm}-01`;
    const to = `${y}-${mm}-${last}`;
    const sec: DashSection = { title: `${this.label(who)} - Export SOW report, no SOWs`, login: this.label(who), period: `Reporting dates ${fmt(from)} - ${fmt(to)} (a year ahead)`, month: `${fmt(from)} - ${fmt(to)}`, tables: [] };
    await this.step(`${sec.login}: Reports with dates that have no SOW (${fmt(from)} - ${fmt(to)})`, () =>
      this.guard(sec, 'Reports (no SOWs)', async () => {
        const rp = new SowReportsPage(this.sow.page(who).page);
        await rp.open();
        await rp.setRange(from, to);
        const shown = await rp.dateText();
        const found = await rp.found();
        const exp = await rp.export(test.info().outputPath('downloads'));
        const rows = exp.file ? (await readSheet(exp.file)).rows.length : 0;
        sec.tables.push({
          title: '1. Dates without SOWs',
          columns: ['What', 'Expected', 'Shown'],
          rows: [
            { cells: ['Reporting dates', `${fmt(from)} - ${fmt(to)}`, shown], ok: sameRange(shown, from, to), why: `Reporting dates "${shown}"` },
            { cells: ['Dates sent to the server', `${from} to ${to}`, rp.sent || '(no request seen)'], ok: rp.sent === `${from} to ${to}`, why: `the portal asked the server for ${rp.sent || 'nothing'}` },
            { cells: ['SOWs found', '0', found.text || '(not shown)'], ok: found.count === 0 || (found.count === undefined && /no\s*sow/i.test(found.text)), why: `"${found.text}" for dates without SOWs` },
            { cells: ['Export Excel', 'disabled, or a file without rows', exp.file ? `${exp.name}: ${rows} row(s)` : exp.enabled ? 'enabled, nothing downloaded' : 'disabled'], ok: !exp.file || rows === 0, why: `Export gave ${rows} row(s) for dates without SOWs` },
          ],
        });
      }),
    );
    this.close(sec, who);
  }
}
