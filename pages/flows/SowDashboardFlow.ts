import { expect, test } from '../../fixtures/auth.fixture';
import type { ScenarioContext } from '../../fixtures/auth.fixture';
import * as fs from 'node:fs';
import { sowDashConfig, type DashBucket, type DashWho } from '../../config/sowDashboard.config';
import { SowFlow } from './SowFlow';
import { SowListReaderPage, type SowListRead, type SowListRow } from '../SowListReaderPage';
import { SowDashboardPage, monthName, type CardKind, type DashRead } from '../SowDashboardPage';
import type { DashReport, DashRow, DashSection, DashTable } from '../../utilities/report/sowDashboardHtml';

/** A calendar month: the current one or the one before it (Asia/Kolkata by default). */
export interface Period {
  kind: 'current' | 'previous';
  label: string;
  year: number;
  month: number;
  name: string;
  from: string;
  to: string;
}

export function periods(now = new Date(), tz = sowDashConfig.timezone): Period[] {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: '2-digit' }).formatToParts(now);
  const y = Number(parts.find((p) => p.type === 'year')!.value);
  const m = Number(parts.find((p) => p.type === 'month')!.value);
  const make = (kind: Period['kind'], year: number, month: number): Period => {
    const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const mm = String(month).padStart(2, '0');
    return { kind, label: kind === 'current' ? 'current month' : 'previous month', year, month, name: monthName(year, month), from: `${year}-${mm}-01`, to: `${year}-${mm}-${last}` };
  };
  return [make('current', y, m), m === 1 ? make('previous', y - 1, 12) : make('previous', y, m - 1)];
}

const pct = (count: number, total: number) => (total ? Math.round((count * 100) / total) : 0);
const zoneTitle = (z: string) => z.trim().toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
const BUCKET_TEXT: Record<DashBucket, string> = { pending: 'Pending', approved: 'Approved (incl. Updated and Approved)', rejected: 'Rejected', expired: 'Expired' };

export interface ZoneStat {
  zone: string;
  total: number;
  pending: number;
  approved: number;
  rejected: number;
  expired: number;
}

/** Counts per dashboard bucket. */
export function bucketCounts(rows: SowListRow[]): Record<DashBucket, number> {
  const out: Record<DashBucket, number> = { pending: 0, approved: 0, rejected: 0, expired: 0 };
  for (const r of rows) if (r.bucket) out[r.bucket]++;
  return out;
}

/** Zone figures: a SOW counts once in each distinct zone of its Lane 1 / Lane 2. */
export function zoneStats(rows: SowListRow[]): ZoneStat[] {
  const map = new Map<string, ZoneStat>();
  for (const r of rows) {
    for (const z of new Set([r.zone1, r.zone2].filter(Boolean).map(zoneTitle))) {
      const s = map.get(z) ?? { zone: z, total: 0, pending: 0, approved: 0, rejected: 0, expired: 0 };
      s.total++;
      if (r.bucket) s[r.bucket]++;
      map.set(z, s);
    }
  }
  return [...map.values()].sort((a, b) => a.zone.localeCompare(b.zone));
}

/** Label of a zone tile (portal rule): "No SOWs" for an empty zone, else by the UNROUNDED approved %. */
export function zonePill(approved: number, total: number, cfg = sowDashConfig): string {
  if (!total) return cfg.zonePills.none;
  const raw = (approved * 100) / total;
  return raw >= cfg.onTrackFrom ? cfg.zonePills.onTrack : raw >= cfg.behindBelow ? cfg.zonePills.atRisk : cfg.zonePills.behind;
}

/**
 * I2679 - SOW Dashboard against the SOW List (TC18 Operations Manager, TC19 BA) and the SOW List filters (TC20/TC21).
 * The SOW List of the login is read page by page for the month (This Month / Last Month); the counts by status and by
 * zone are worked out from those rows and compared with the dashboard's cards, zone tiles and approval donut.
 * Every comparison is a row of a report table; differences are soft failures so every month and login is still checked.
 */
export class SowDashboardFlow {
  readonly sow: SowFlow;
  private n = 0;
  readonly report: DashReport;

  constructor(
    private readonly s: ScenarioContext,
    kind: DashReport['kind'],
    private readonly cfg = sowDashConfig,
  ) {
    this.sow = new SowFlow(s);
    this.report = {
      kind,
      title: kind === 'dashboard' ? 'SOW Dashboard validated against the SOW List' : 'SOW List filters validated against the full SOW List',
      rules: [
        'Source of truth: the SOW List of the same login, read page by page (Next until the last page) for the month: date range "This Month" (current) or "Last Month" (previous). The month is the SOW\'s Reporting Date.',
        'Operations Manager (and IT / Operations): Expired SOWs are not listed and not counted (no Expired card, donut segment or status filter). BA: Expired SOWs are listed and counted.',
        '"Updated and Approved" (approved after the Operations Manager\'s edit) counts as Approved.',
        'Total = number of rows in the SOW List for the month. Status count = rows with that status.',
        'Card % = round(status count / total x 100). Card bar width = that %.',
        'Donut: legend "count · %" with % = round(count / total x 100); centre = Approved %; each arc = count / total of the ring.',
        'Zone: a SOW counts once in each distinct zone of its Lane 1 and Lane 2 (so the zone totals add up to more than the month total).',
        `Zone ring % = round(zone Approved / zone SOWs x 100). Label on the unrounded %: "${cfg.zonePills.onTrack}" from ${cfg.onTrackFrom}%, "${cfg.zonePills.atRisk}" from ${cfg.behindBelow}%, "${cfg.zonePills.behind}" below ${cfg.behindBelow}%; "${cfg.zonePills.none}" (no %) for a zone without SOWs; "· N waiting" = zone Pending.`,
        'A card with 0 SOWs does not open the SOW List (only cards with SOWs are clickable).',
        'Zone bar: each coloured part = status count / zone SOWs x 100 % of the bar.',
        'Card arrow: opens the SOW List for the same month (and status); its "Showing ... of N entries" must equal the card.',
      ],
      sections: [],
    };
    if (kind === 'filters')
      this.report.rules = [
        `Months: Current month = the SOW List date range "${cfg.dateRanges.current}", Previous month = "${cfg.dateRanges.previous}". Every case prints the month it used next to the filters applied.`,
        'Source of truth: the SOW List of the same login for that month, read page by page (Next until the last page), with no filter.',
        'Operations Manager (and IT / Operations): Expired SOWs are not shown and there is no Expired status option or count. BA: Expired is shown and is a status option.',
        'Apply is mandatory: a filter only takes effect after the Apply button is clicked. Reset alone brings back the default records (current month, every status).',
        'BA filter (Operations Manager only): its options must offer every BA in the BA Name column, and choosing a BA must show exactly the SOWs with that BA Name.',
        'Expected rows = the reference SOWs matching ALL applied filters. Lane matches Lane 1 or Lane 2. Approved includes "Updated and Approved". Trailer Number = contains the text.',
        'Each case passes only if the SOW List count = expected, every row read (all pages) matches the filters and no expected SOW is missing.',
      ];
  }

  step<T>(title: string, body: () => Promise<T>): Promise<T> {
    return test.step(`Step ${++this.n}: ${title}`, body);
  }

  private kindOf(who: DashWho): 'ops' | 'ba' {
    return who === 'ops' ? 'ops' : 'ba';
  }

  loginLabel(who: DashWho, baName = ''): string {
    if (who === 'ops') return this.sow.label('ops');
    return `${who === 'ba2' ? 'BA 2' : 'BA 1'}${baName ? ` (${baName})` : ''}`;
  }

  async login(who: DashWho): Promise<void> {
    await this.sow.login(who);
  }

  async logout(who: DashWho): Promise<void> {
    await this.sow.logout(who);
  }

  pageOf(who: DashWho) {
    return this.sow.page(who).page;
  }

  /** Writes the report JSON and attaches it (read by the HTML report). */
  async attach(): Promise<void> {
    const name = this.report.kind === 'dashboard' ? 'SOW Dashboard report' : 'SOW List Filters report';
    const file = test.info().outputPath(`${this.report.kind === 'dashboard' ? 'sow-dashboard' : 'sow-list-filters'}.json`);
    fs.writeFileSync(file, JSON.stringify(this.report, null, 2));
    await test.info().attach(name, { path: file, contentType: 'application/json' });
  }

  /** Ends a section: logs each failed row and makes ONE soft failure listing them, so the run goes on. */
  private close(sec: DashSection, who: DashWho): void {
    this.report.sections.push(sec);
    const failed = sec.tables.filter((t) => !t.info).flatMap((t) => t.rows.filter((r) => !r.ok).map((r) => `${t.title}: ${r.why ?? r.cells.join(' | ')}`));
    const total = sec.tables.filter((t) => !t.info).reduce((a, t) => a + t.rows.length, 0);
    const role = this.sow.role(who);
    if (failed.length) for (const f of failed) this.s.log.fail(role, `${sec.login} - ${sec.month}: ${f}`);
    else this.s.log.pass(role, `${sec.login} - ${sec.month} (${sec.period}): all ${total} checks passed`);
    expect.soft(failed, `${sec.login} - ${sec.month} (${sec.period}): every check should pass`).toEqual([]);
  }

  /** Runs one part and keeps going if it breaks: the error becomes a failed row of that section. */
  private async guard(sec: DashSection, what: string, run: () => Promise<void>): Promise<void> {
    try {
      await run();
    } catch (e) {
      const text = e instanceof Error ? e.message : String(e);
      const first = text.split('\n').find((l) => l.trim())?.trim() ?? 'error';
      // Which element it was waiting for ("waiting for getByRole('button', { name: /reset/i })"), to tell the clicks apart.
      const waiting = /waiting for (.+)/.exec(text)?.[1]?.trim();
      const msg = waiting ? `${first} (waiting for ${waiting})` : first;
      sec.tables.push({ title: `${what} - could not be completed`, columns: ['Error'], rows: [{ cells: [msg], ok: false, why: `${what} stopped: ${msg}` }] });
      const page = this.lastPage;
      if (page) {
        const shot = await page.screenshot({ fullPage: true }).catch(() => undefined);
        if (shot) await test.info().attach(`${what} - screenshot where it stopped`, { body: shot, contentType: 'image/png' }).catch(() => undefined);
        await page.keyboard.press('Escape').catch(() => undefined);
        await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => undefined);
      }
    }
  }

  private lastPage?: import('@playwright/test').Page;

  // ---------------- SOW List: the month's data ----------------

  /** Opens the SOW List and selects a range (This Month / Last Month) with Apply. */
  async listFor(who: DashWho, p: Period): Promise<SowListReaderPage> {
    const page = this.pageOf(who);
    this.lastPage = page;
    const list = new SowListReaderPage(page, this.cfg);
    await list.open();
    await list.resetFilters().catch(() => undefined);
    await list.chooseRange(p.kind === 'current' ? this.cfg.dateRanges.current : this.cfg.dateRanges.previous);
    await list.applyFilters();
    return list;
  }

  /** Table "SOW List (source data)" and its checks; returns the rows. */
  private listTable(who: DashWho, p: Period, read: SowListRead, defaultTotal?: number): DashTable {
    const kind = this.kindOf(who);
    const b = bucketCounts(read.rows);
    const rows: DashRow[] = [];
    const statusCount = new Map<string, number>();
    for (const r of read.rows) statusCount.set(r.status, (statusCount.get(r.status) ?? 0) + 1);
    for (const [status, n] of [...statusCount.entries()].sort()) {
      const known = !!this.cfg.listStatus[status.toLowerCase()];
      rows.push({ cells: ['SOW Status', status, String(n), known ? `counted as ${BUCKET_TEXT[this.cfg.listStatus[status.toLowerCase()]]}` : 'UNKNOWN status'], ok: known, why: known ? undefined : `unknown SOW Status "${status}"` });
    }
    rows.push({ cells: ['Total rows read', `${read.pages} page(s) x ${read.pageSize} rows`, String(read.rows.length), `"Showing ... of ${read.total} entries"`], ok: read.rows.length === read.total && !read.problems.length, why: read.problems.join('; ') || `${read.rows.length} rows read, list says ${read.total}` });
    const outside = read.rows.filter((r) => !(r.reportingDate >= p.from && r.reportingDate <= p.to));
    rows.push({ cells: ['Date range', read.dateRange || '(empty)', String(outside.length), `rows with a Reporting Date outside ${p.from} to ${p.to}`], ok: outside.length === 0, why: `${outside.length} row(s) outside ${p.name}: ${outside.slice(0, 5).map((r) => `${r.sowId} (${r.reporting})`).join(', ')}` });
    if (kind === 'ops') rows.push({ cells: ['Expired SOWs', 'must not be listed for the Operations Manager', String(b.expired), 'expected 0'], ok: b.expired === 0, why: `${b.expired} Expired SOW(s) listed for the Operations Manager` });
    if (defaultTotal !== undefined)
      rows.push({ cells: ['Default list (no date chosen)', 'must be the current month', String(defaultTotal), `This Month = ${read.total}`], ok: defaultTotal === read.total, why: `the SOW List without a date shows ${defaultTotal} SOWs, This Month shows ${read.total}` });
    return {
      title: '1. SOW List (source data)',
      formula: `Every page read; ${BUCKET_TEXT.approved} -> Approved bucket.`,
      columns: ['What', 'Detail', 'Count', 'Rule'],
      rows,
      notes: [`Buckets: ${this.cfg.buckets[kind].map((k) => `${BUCKET_TEXT[k]} ${b[k]}`).join(' · ')} · Total ${read.rows.length}`],
    };
  }

  // ---------------- Dashboard vs SOW List ----------------

  /**
   * One month of one login: the SOW List (all pages), then the dashboard, then the card arrows. SOWs keep changing on QA
   * while the test reads (a Pending SOW whose slot passes becomes Expired), so when anything differs the whole month is
   * read once more; the second reading is reported, with the SOWs whose status changed in between.
   */
  async checkMonth(who: DashWho, p: Period): Promise<void> {
    const first = await this.monthOnce(who, p);
    const failed = (x: DashSection) => x.tables.some((t) => t.rows.some((r) => !r.ok));
    if (!failed(first.sec)) {
      this.close(first.sec, who);
      return;
    }
    this.s.log.warn(this.sow.role(who), `${first.sec.login} - ${p.name}: differences found; reading the SOW List and the dashboard again (SOWs may have changed status meanwhile)`);
    const second = await this.monthOnce(who, p, ' (second reading)');
    const before = new Map(first.rows.map((r) => [r.sowId, r.status]));
    const after = new Map(second.rows.map((r) => [r.sowId, r.status]));
    const changed = [...new Set([...before.keys(), ...after.keys()])]
      .filter((id) => before.get(id) !== after.get(id))
      .map((id) => `SOW ${id}: ${before.get(id) ?? '(not listed)'} -> ${after.get(id) ?? '(not listed)'}`);
    second.sec.tables.unshift({
      title: '0. Read twice',
      columns: ['Why', 'First reading', 'SOWs that changed status in between'],
      rows: [],
      notes: [
        `The first reading had ${first.sec.tables.reduce((a, t) => a + t.rows.filter((r) => !r.ok).length, 0)} difference(s): ${first.sec.tables.flatMap((t) => t.rows.filter((r) => !r.ok).map((r) => r.why ?? '')).slice(0, 4).join(' | ')}`,
        changed.length ? `Changed while checking: ${changed.join('; ')}. The second reading below is the result.` : 'No SOW changed status in between: the differences are real.',
      ],
    });
    this.close(second.sec, who);
  }

  private async monthOnce(who: DashWho, p: Period, suffix = ''): Promise<{ sec: DashSection; rows: SowListRow[] }> {
    const kind = this.kindOf(who);
    const sec: DashSection = { title: '', login: this.loginLabel(who), period: p.label, month: p.name, tables: [] };
    let read: SowListRead | undefined;
    await this.step(`${this.loginLabel(who)}: SOW List for ${p.name} (${p.label}), every page${suffix}`, () =>
      this.guard(sec, 'SOW List', async () => {
        let defaultTotal: number | undefined;
        if (p.kind === 'current') {
          const page = this.pageOf(who);
          const l = new SowListReaderPage(page, this.cfg);
          await l.open();
          await l.resetFilters().catch(() => undefined);
          defaultTotal = (await l.showing()).total;
        }
        const list = await this.listFor(who, p);
        read = await list.readAll();
        const ba = read.rows.find((r) => r.baName)?.baName ?? '';
        if (kind === 'ba') sec.login = this.loginLabel(who, ba);
        sec.tables.push(this.listTable(who, p, read, defaultTotal));
        this.s.log.info(this.sow.role(who), `SOW List ${p.name}: ${read.rows.length} SOWs over ${read.pages} page(s): ${JSON.stringify(bucketCounts(read.rows))}`);
      }),
    );
    if (!read) return { sec, rows: [] };
    const rows = read.rows;
    await this.step(`${sec.login}: SOW Dashboard for ${p.name}${suffix} - cards, zones and donut against the SOW List`, () =>
      this.guard(sec, 'SOW Dashboard', async () => {
        const dash = new SowDashboardPage(this.pageOf(who), this.cfg);
        await dash.open();
        if (p.kind === 'current') {
          const shown = await dash.month();
          sec.tables.push({ title: '2. Dashboard month', columns: ['What', 'Expected', 'Shown'], rows: [{ cells: ['Month selected by default', p.name, shown || '(empty)'], ok: shown === p.name, why: `default month "${shown}", expected "${p.name}"` }] });
        } else {
          await dash.selectMonth(p.year, p.month);
          const shown = await dash.month();
          sec.tables.push({ title: '2. Dashboard month', columns: ['What', 'Expected', 'Shown'], rows: [{ cells: ['Month chosen in the month picker', p.name, shown || '(empty)'], ok: shown === p.name, why: `month "${shown}", expected "${p.name}"` }] });
        }
        const d = await dash.read();
        sec.tables.push(...this.compare(who, p, rows, d));
      }),
    );
    if (this.cfg.drillDown) {
      await this.step(`${sec.login}: each dashboard card opens the SOW List with the same count (${p.name})`, () =>
        this.guard(sec, 'Card arrows', async () => {
          sec.tables.push(await this.drillDown(who, p, rows));
        }),
      );
    }
    sec.title = `${sec.login} - ${p.name} (${p.label})`;
    return { sec, rows };
  }

  /** The dashboard's cards, donut and zone tiles against the SOW List rows. */
  private compare(who: DashWho, p: Period, rows: SowListRow[], d: DashRead): DashTable[] {
    const kind = this.kindOf(who);
    const tol = this.cfg.drawTolerance;
    const b = bucketCounts(rows);
    const total = rows.length;
    const buckets = this.cfg.buckets[kind];
    const labels = this.cfg.cardLabels[kind];
    const out: DashTable[] = [];
    // Approved = "Approved" + "Updated and Approved" (same as the SOW List filters and reports).
    const updated = rows.filter((r) => r.bucket === 'approved' && /updated/i.test(r.status)).length;
    const listCount = (k: DashBucket) => (k === 'approved' ? `${b[k]} (${b[k] - updated} Approved + ${updated} Updated and Approved)` : String(b[k]));

    // ---- Cards
    const cardRows: DashRow[] = [];
    const totalCard = d.cards.find((c) => c.kind === 'total');
    cardRows.push({
      cells: [labels.total, totalCard?.label ?? '(missing)', String(total), String(totalCard?.value ?? '(missing)'), 'rows in the SOW List', '-', '-', totalCard?.month ?? ''],
      ok: !!totalCard && totalCard.value === total && totalCard.label.toLowerCase() === labels.total.toLowerCase() && totalCard.month === p.name,
      why: `${labels.total}: expected ${total} for ${p.name}, shown "${totalCard?.label}" ${totalCard?.value} (${totalCard?.month})`,
    });
    for (const k of buckets) {
      const c = d.cards.find((x) => x.kind === k);
      const share = pct(b[k], total);
      const ok = !!c && c.value === b[k] && c.share === share && c.label.toLowerCase() === labels[k].toLowerCase() && (c.bar === null || Math.abs(c.bar - share) <= tol);
      cardRows.push({
        cells: [labels[k], c?.label ?? '(missing)', listCount(k), String(c?.value ?? '(missing)'), `round(${b[k]} / ${total} x 100)`, `${share}%`, c?.share !== null && c?.share !== undefined ? `${c.share}%` : '(missing)', c?.bar !== null && c?.bar !== undefined ? `bar ${c.bar}%` : ''],
        ok,
        why: `${labels[k]}: expected ${b[k]} (${share}%), shown ${c ? `"${c.label}" ${c.value} (${c.share}%, bar ${c.bar}%)` : 'no card'}`,
      });
    }
    if (kind === 'ops') {
      const exp = d.cards.find((c) => c.kind === 'expired');
      cardRows.push({ cells: ['Expired', exp ? exp.label : '(none)', '-', exp ? String(exp.value) : '-', 'no Expired card for the Operations Manager', '-', '-', ''], ok: !exp, why: 'an Expired card is shown to the Operations Manager' });
    }
    out.push({ title: '3. Cards', formula: 'Card % = round(status count / total x 100); the bar is filled to that %. Approved = "Approved" + "Updated and Approved".', columns: ['Card', 'Caption shown', 'SOW List', 'Dashboard', 'Formula', 'Expected %', 'Dashboard %', 'Other'], rows: cardRows });

    // ---- Donut
    const donutRows: DashRow[] = [];
    const dn = d.donut;
    if (!dn) {
      donutRows.push({ cells: ['Approval status donut', '-', '-', '-', '-', '(not shown)'], ok: total === 0, why: 'the Approval status donut is not shown' });
    } else {
      const sub = `Of the ${total} SOWs in ${p.name}`;
      donutRows.push({ cells: ['Subtitle', sub, dn.subtitle, '-', '-', '-'], ok: dn.subtitle.toLowerCase() === sub.toLowerCase(), why: `subtitle "${dn.subtitle}", expected "${sub}"` });
      const centre = pct(b.approved, total);
      donutRows.push({ cells: ['Centre (approved %)', `${centre}%`, dn.centre !== null ? `${dn.centre}%` : '(missing)', `round(${b.approved} / ${total} x 100)`, '-', dn.aria], ok: dn.centre === centre, why: `centre ${dn.centre}%, expected ${centre}%` });
      for (const k of buckets) {
        const row = dn.legend.find((l) => l.bucket === k);
        const share = pct(b[k], total);
        const arc = dn.arcs.find((a) => a.colour === this.cfg.colours[k]);
        const arcExp = total ? (b[k] * 100) / total : 0;
        const arcOk = b[k] === 0 ? !arc || arc.share <= tol : !!arc && Math.abs(arc.share - arcExp) <= tol;
        donutRows.push({
          cells: [this.cfg.donutLabels[k], `${b[k]} · ${share}%`, row ? `${row.count} · ${row.share}%` : '(missing)', `round(${b[k]} / ${total} x 100)`, `${arcExp.toFixed(1)}%`, arc ? `${arc.share}%` : '(no arc)'],
          ok: !!row && row.count === b[k] && row.share === share && arcOk,
          why: `${this.cfg.donutLabels[k]}: expected ${b[k]} · ${share}% (arc ${arcExp.toFixed(1)}%), shown ${row ? `${row.count} · ${row.share}%` : 'no legend row'} (arc ${arc?.share ?? '-'}%)`,
        });
      }
      if (kind === 'ops') {
        const exp = dn.legend.find((l) => l.bucket === 'expired');
        donutRows.push({ cells: ['Expired', 'not shown to the Operations Manager', exp ? `${exp.count} · ${exp.share}%` : '(none)', '-', '-', '-'], ok: !exp, why: 'Expired is in the Operations Manager donut' });
      }
    }
    out.push({ title: '4. Approval status donut', formula: 'Legend = count · round(count / total x 100)%; arc = count / total of the ring (± a small gap between arcs).', columns: ['Segment', 'Expected (SOW List)', 'Dashboard', 'Formula', 'Expected arc', 'Drawn arc'], rows: donutRows });

    // ---- Zones
    const zoneRows: DashRow[] = [];
    const stats = zoneStats(rows);
    const names = new Set([...stats.map((z) => z.zone), ...d.zones.map((z) => zoneTitle(z.name))]);
    for (const name of [...names].sort()) {
      const st = stats.find((z) => z.zone === name) ?? { zone: name, total: 0, pending: 0, approved: 0, rejected: 0, expired: 0 };
      const tile = d.zones.find((z) => zoneTitle(z.name) === name);
      const ring = pct(st.approved, st.total);
      const label = zonePill(st.approved, st.total);
      const pill = st.total ? `${label} · ${st.pending} waiting` : label;
      const expCounts = buckets.map((k) => `${this.cfg.zoneCountLabels[k]} ${st[k]}`).join(', ');
      if (!tile) {
        zoneRows.push({ cells: [name, String(st.total), expCounts, '(no tile)', `${ring}%`, '-', pill, '-'], ok: st.total === 0, why: `zone ${name}: ${st.total} SOW(s) in the SOW List but no tile on the dashboard` });
        continue;
      }
      const shownCounts = buckets.map((k) => `${this.cfg.zoneCountLabels[k]} ${tile.counts[k] ?? '-'}`).join(', ');
      const countsOk = buckets.every((k) => tile.counts[k] === st[k]) && (kind === 'ba' || tile.counts.expired === undefined);
      const barsOk = buckets.every((k) => (st.total ? Math.abs((tile.bars[k] ?? 0) - (st[k] * 100) / st.total) <= tol : true));
      // "! Behind · 0 waiting": the label for the ring % and the zone's Pending count.
      const waiting = /(\d+)\s*waiting/i.exec(tile.pill);
      const pillOk = st.total ? tile.pill.toLowerCase().includes(label.toLowerCase()) && !!waiting && Number(waiting[1]) === st.pending : tile.pill.toLowerCase().includes(label.toLowerCase());
      // An empty zone shows no % in its ring.
      const ringOk = st.total ? tile.ringText === ring : tile.ringText === null || tile.ringText === 0;
      const ok = tile.total === st.total && tile.approved === st.approved && countsOk && ringOk && pillOk && barsOk && (tile.ringArc === null || Math.abs(tile.ringArc - (st.total ? (st.approved * 100) / st.total : 0)) <= tol);
      zoneRows.push({
        cells: [name, `${st.approved} of ${st.total}`, expCounts, `${tile.approved} of ${tile.total}; ${shownCounts}`, st.total ? `${ring}% (round(${st.approved} / ${st.total} x 100))` : 'no % (empty zone)', tile.ringText === null ? '(none)' : `${tile.ringText}%`, pill, tile.pill],
        ok,
        why: `zone ${name}: expected ${st.approved} of ${st.total} approved (${ring}%, ${expCounts}, "${pill}"), shown ${tile.approved} of ${tile.total} (${tile.ringText}%, ${shownCounts}, "${tile.pill}")${barsOk ? '' : `, bar ${JSON.stringify(tile.bars)}`}`,
      });
    }
    const title = this.cfg.zoneTitle[kind];
    zoneRows.unshift({ cells: ['Section caption', title, '-', d.zoneTitle || '(missing)', '-', '-', '-', '-'], ok: d.zoneTitle.toLowerCase() === title.toLowerCase(), why: `zone section "${d.zoneTitle}", expected "${title}"` });
    out.push({
      title: '5. Zones',
      formula: 'A SOW counts once in each distinct zone of Lane 1 / Lane 2. Ring % = round(zone Approved / zone SOWs x 100). Label on the unrounded %: On track >= 90, At risk >= 75, Behind < 75, "No SOWs" for an empty zone; "N waiting" = zone Pending.',
      columns: ['Zone', 'Approved of zone SOWs (SOW List)', 'Counts (SOW List)', 'Dashboard', 'Expected ring', 'Dashboard ring', 'Expected label', 'Dashboard label'],
      rows: zoneRows,
    });
    return out;
  }

  /** Each card's arrow: the SOW List opens for the month (and status) and shows the card's count. */
  private async drillDown(who: DashWho, p: Period, rows: SowListRow[]): Promise<DashTable> {
    const kind = this.kindOf(who);
    const page = this.pageOf(who);
    const b = bucketCounts(rows);
    const out: DashRow[] = [];
    const cards: CardKind[] = ['total', ...this.cfg.buckets[kind]];
    const statusParam: Record<DashBucket, RegExp> = { pending: /PENDING/i, approved: /APPROVED/i, rejected: /REJECTED/i, expired: /EXPIRED/i };
    for (const k of cards) {
      const dash = new SowDashboardPage(page, this.cfg);
      await dash.open();
      if (p.kind === 'previous') await dash.selectMonth(p.year, p.month);
      const expected = k === 'total' ? rows.length : b[k];
      const label = this.cfg.cardLabels[kind][k];
      try {
        // A card with 0 SOWs does not open the SOW List on QA: that is correct when the SOW List also has none.
        const opened = await dash.openCard(k, expected === 0 ? 5_000 : 20_000);
        if (!opened) {
          out.push({ cells: [label, String(expected), expected === 0 ? '(not opened: nothing to show)' : '(not opened)', '-', '-'], ok: expected === 0, why: `${label} arrow: the SOW List did not open (card count ${expected})` });
          continue;
        }
        const list = new SowListReaderPage(page, this.cfg);
        await expect(list.list.table()).toBeVisible({ timeout: 30_000 });
        await page.waitForTimeout(500);
        const shown = (await list.showing()).total;
        const url = new URL(page.url());
        const from = url.searchParams.get('fromDate') ?? '';
        const to = url.searchParams.get('toDate') ?? '';
        const status = url.searchParams.get('status') ?? '';
        const urlOk = from === p.from && to === p.to && (k === 'total' ? !status : statusParam[k].test(status));
        out.push({ cells: [label, String(expected), String(shown), `${from} to ${to}${status ? `, status ${status}` : ''}`, await list.dateRange()], ok: shown === expected && urlOk, why: `${label} arrow: SOW List shows ${shown}, card/list count ${expected}; filter ${from} to ${to} ${status}` });
      } catch (e) {
        out.push({ cells: [label, String(expected), '(not opened)', '-', '-'], ok: false, why: `${label} arrow: ${(e instanceof Error ? e.message : String(e)).split('\n')[0]}` });
      }
    }
    return { title: '6. Card arrow -> SOW List', formula: 'Clicking a card opens the SOW List for the month (and that status); "Showing ... of N entries" must equal the card.', columns: ['Card', 'Expected count', 'SOW List shows', 'Filter in the address', 'Date box'], rows: out };
  }

  // ---------------- SOW List filters ----------------

  /** TC20/TC21: every filter of the SOW List against the full list of the current month. */
  async checkFilters(who: DashWho): Promise<void> {
    const kind = this.kindOf(who);
    const [cur, prev] = periods();
    const sec: DashSection = { title: '', login: this.loginLabel(who), period: `Current month: ${cur.name} · Previous month: ${prev.name}`, month: cur.name, tables: [] };
    const page = this.pageOf(who);
    this.lastPage = page;
    let base: SowListRead | undefined;
    let defaultTotal = 0;

    await this.step(`${this.loginLabel(who)}: SOW List for ${cur.name} - every page (the reference for the filters)`, () =>
      this.guard(sec, 'Reference list', async () => {
        const l = new SowListReaderPage(page, this.cfg);
        await l.open();
        await l.resetFilters().catch(() => undefined);
        defaultTotal = (await l.showing()).total;
        const list = await this.listFor(who, cur);
        base = await list.readAll();
        const ba = base.rows.find((r) => r.baName)?.baName ?? '';
        if (kind === 'ba') sec.login = this.loginLabel(who, ba);
        sec.tables.push(this.listTable(who, cur, base, defaultTotal));
      }),
    );
    if (!base) {
      this.close(sec, who);
      return;
    }
    const ref = base;
    const list = new SowListReaderPage(page, this.cfg);
    const f = this.cfg.listFilters;

    // Filter bar: which filters this login has, and the Status options.
    await this.step(`${sec.login}: the filter bar offers the right filters and statuses`, () =>
      this.guard(sec, 'Filter bar', async () => {
        const rows: DashRow[] = [];
        for (const [name, dd] of Object.entries(f)) {
          const want = name !== 'ba' || kind === 'ops';
          const has = await list.hasDropdown(dd);
          rows.push({ cells: [`${name === 'ba' ? 'BA' : name[0].toUpperCase() + name.slice(1)} filter`, want ? 'shown' : 'not shown (BA login)', has ? 'shown' : 'not shown'], ok: has === want, why: `${name} filter ${has ? 'shown' : 'missing'}, expected ${want ? 'shown' : 'not shown'}` });
        }
        const opts = await list.options(f.status);
        const want = this.cfg.statusOptions[kind];
        rows.push({ cells: ['Status options', want.join(', '), opts.join(', ')], ok: want.length === opts.length && want.every((w) => opts.some((o) => o.toLowerCase() === w.toLowerCase())), why: `Status options "${opts.join(', ')}", expected "${want.join(', ')}"` });
        sec.tables.push({ title: '2. Filter bar', columns: ['Filter', 'Expected', 'Shown'], rows });
      }),
    );

    // ---------------- Filter cases: every filter on its own, then every combination ----------------
    // Dimensions of the filter bar (BA only for the Operations Manager). Values come from the SOW List itself, so each
    // combination is built from one real SOW and must find at least that SOW.
    type Dim = 'plant' | 'lane' | 'ba' | 'status' | 'trailer';
    type Values = Partial<Record<Dim, string>>;
    const DIM_TEXT: Record<Dim, string> = { plant: 'Plant', lane: 'Lane', ba: 'BA', status: 'Status', trailer: 'Trailer Number' };
    const dims: Dim[] = kind === 'ops' ? ['plant', 'lane', 'ba', 'status', 'trailer'] : ['plant', 'lane', 'status', 'trailer'];
    const optionOf = (b?: DashBucket) => Object.entries(this.cfg.statusOptionBucket).find(([o, x]) => x === b && this.cfg.statusOptions[kind].includes(o))?.[0] ?? '';
    const valueOf = (r: SowListRow, d: Dim): string =>
      d === 'plant' ? r.plant : d === 'lane' ? r.lane1 || r.lane2 : d === 'ba' ? r.baName : d === 'status' ? optionOf(r.bucket) : r.trailerNumber;
    const matches = (r: SowListRow, v: Values) =>
      (!v.plant || r.plant === v.plant) &&
      (!v.lane || r.lane1 === v.lane || r.lane2 === v.lane) &&
      (!v.ba || r.baName === v.ba) &&
      (!v.status || r.bucket === this.cfg.statusOptionBucket[v.status]) &&
      (!v.trailer || r.trailerNumber.toUpperCase().includes(v.trailer.toUpperCase()));
    const choose = async (v: Values) => {
      if (v.plant) await list.choose(f.plant, v.plant);
      if (v.lane) await list.choose(f.lane, v.lane);
      if (v.ba) await list.choose(f.ba, v.ba);
      if (v.status) await list.choose(f.status, v.status);
      if (v.trailer) await list.trailerSearch().fill(v.trailer);
    };
    const perFilter = Math.max(1, Number(process.env.SOW_FILTER_VALUES_PER_FILTER ?? 3));
    // Most used values first (so the test data is the data that matters).
    const topValues = (rows: SowListRow[], d: Dim, n: number) => {
      const counts = new Map<string, number>();
      for (const r of rows) for (const v of d === 'lane' ? [r.lane1, r.lane2] : [valueOf(r, d)]) if (v) counts.set(v, (counts.get(v) ?? 0) + 1);
      return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([v]) => v);
    };

    // Last Month reference (every page), for the Last Month combinations.
    let prevRef: SowListRead | undefined;
    await this.step(`${sec.login}: SOW List for ${prev.name} - every page (the reference for the Last Month filters)`, () =>
      this.guard(sec, 'Last Month reference', async () => {
        prevRef = await (await this.listFor(who, prev)).readAll();
      }),
    );

    // BA filter (Operations Manager): based on the BA Name column - every BA Name of the list must be an option.
    const baOffered = new Map<string, string>();
    if (dims.includes('ba')) {
      await this.step(`${sec.login}: BA filter offers every BA of the BA Name column`, () =>
        this.guard(sec, 'BA filter options', async () => {
          const opts = await list.options(f.ba);
          const names = [...new Set([...ref.rows, ...(prevRef?.rows ?? [])].map((r) => r.baName).filter(Boolean))];
          const rows: DashRow[] = names.map((n) => {
            // Option "NAME-CODE" (or "NAME (CODE)") -> NAME, compared with the BA Name column.
            const opt = opts.find((o) => o.replace(/\s*-\s*[\w.]+$|\s*\([^)]*\)$/, '').trim().toUpperCase() === n.trim().toUpperCase());
            if (opt) baOffered.set(n, opt);
            const nCur = ref.rows.filter((r) => r.baName === n).length;
            const nPrev = prevRef ? prevRef.rows.filter((r) => r.baName === n).length : 0;
            return { cells: [n, String(nCur), prevRef ? String(nPrev) : '-', opt ?? '(not offered)'], ok: !!opt, why: `BA "${n}" is in the BA Name column (${nCur} SOW(s) in ${cur.name}, ${nPrev} in ${prev.name}) but is not offered in the BA filter (${opts.length} options)` };
          });
          sec.tables.push({
            title: '2a. BA filter vs the BA Name column',
            formula: `Every distinct BA Name of the SOW List (Current month: ${cur.name}, Previous month: ${prev.name}) must be an option of the BA filter (options are "NAME-CODE"). The BA filter offers ${opts.length} options.`,
            columns: ['BA Name (column)', `SOWs in ${cur.name}`, `SOWs in ${prev.name}`, 'Option in the BA filter'],
            rows,
          });
        }),
      );
    }
    const baUsable = (r: SowListRow) => !dims.includes('ba') || !baOffered.size || baOffered.has(r.baName);

    type Case = { group: string; range: 'current' | 'previous'; v: Values; refRows: SowListRow[] };
    const cases: Case[] = [];
    // 1) Single filters: every Status option, and the most used values of every other filter.
    for (const d of dims) {
      // BA (Operations Manager): every BA Name in the column, offered or not (a missing option fails that case).
      const vals = d === 'status' ? this.cfg.statusOptions[kind] : d === 'ba' ? [...new Set(ref.rows.map((r) => r.baName).filter(Boolean))] : topValues(ref.rows, d, perFilter);
      for (const v of vals) cases.push({ group: 'Single filter', range: 'current', v: { [d]: v }, refRows: ref.rows });
    }
    // 2) Every combination of 2 or more filters, values taken from one SOW (a different SOW for each combination).
    const subsets: Dim[][] = [];
    for (let mask = 1; mask < 1 << dims.length; mask++) {
      const sub = dims.filter((_, i) => mask & (1 << i));
      if (sub.length >= 2) subsets.push(sub);
    }
    subsets.sort((a, b) => a.length - b.length);
    const seedFor = (rows: SowListRow[], sub: Dim[], i: number) => {
      const usable = rows.filter((r) => sub.every((d) => valueOf(r, d)) && (!sub.includes('ba') || baUsable(r)));
      return usable.length ? usable[(i * 7) % usable.length] : undefined;
    };
    subsets.forEach((sub, i) => {
      const seed = seedFor(ref.rows, sub, i);
      if (seed) cases.push({ group: `${sub.length} filters combined`, range: 'current', v: Object.fromEntries(sub.map((d) => [d, valueOf(seed, d)])), refRows: ref.rows });
    });
    // 3) Last Month: the date range alone, with each filter, and with every filter together.
    if (prevRef) {
      const pr = prevRef.rows;
      cases.push({ group: 'Last Month', range: 'previous', v: {}, refRows: pr });
      dims.forEach((d, i) => {
        const seed = seedFor(pr, [d], i);
        if (seed) cases.push({ group: 'Last Month', range: 'previous', v: { [d]: valueOf(seed, d) }, refRows: pr });
      });
      const all = seedFor(pr, dims, 0);
      if (all) cases.push({ group: 'Last Month', range: 'previous', v: Object.fromEntries(dims.map((d) => [d, valueOf(all, d)])), refRows: pr });
    }

    // Status = Approved covers "Approved" and "Updated and Approved" (there is no separate filter option for the latter).
    const isUpdated = (r: SowListRow) => /updated/i.test(r.status);
    const approvedSplit = (rows: SowListRow[]) => {
      const appr = rows.filter((r) => r.bucket === 'approved');
      const upd = appr.filter(isUpdated).length;
      return `${appr.length - upd} Approved + ${upd} Updated and Approved`;
    };

    // Test data table: what each filter value means in the data.
    const dataRows: DashRow[] = [];
    for (const d of dims) {
      const vals = [...new Set(cases.map((c) => c.v[d]).filter((x): x is string => !!x))];
      for (const v of vals) {
        const nCur = ref.rows.filter((r) => matches(r, { [d]: v })).length;
        const nPrev = prevRef ? prevRef.rows.filter((r) => matches(r, { [d]: v })).length : 0;
        const approved = d === 'status' && this.cfg.statusOptionBucket[v] === 'approved';
        dataRows.push({ cells: [DIM_TEXT[d], approved ? `${v} (incl. Updated and Approved)` : v, approved ? `${nCur} (${approvedSplit(ref.rows)})` : String(nCur), prevRef ? String(nPrev) : '-', String(cases.filter((c) => c.v[d] === v).length)], ok: true, why: '' });
      }
    }
    sec.tables.push({
      title: '3. Test data used by the filters',
      formula: `Every value below is taken from the SOW List of this login (most used values first, ${perFilter} per filter, plus the values of the SOWs used for the combinations). Columns: SOWs with that value in ${cur.name} and ${prev.name}, and how many filter cases use it.`,
      columns: ['Filter', 'Value', `SOWs in ${cur.name}`, `SOWs in ${prev.name}`, 'Used in cases'],
      rows: dataRows,
      info: true,
    });

    const short = (l: string[], n = 10) => (l.length ? l.slice(0, n).join(', ') + (l.length > n ? ` (+${l.length - n} more)` : '') : '-');
    const groups: Record<string, DashRow[]> = {};
    let no = 0;
    for (const c of cases) {
      no++;
      const monthText = c.range === 'previous' ? `Previous month: ${prev.name}` : `Current month: ${cur.name}`;
      const label = [monthText, ...dims.filter((d) => c.v[d]).map((d) => `${DIM_TEXT[d]} = ${c.v[d]}`)].join(' + ');
      const cells = (shown: string, read: string, wrong: string, missing: string, sent: string, expIds: string, expN: string) => [
        String(no),
        label,
        `${monthText} ("${c.range === 'previous' ? this.cfg.dateRanges.previous : this.cfg.dateRanges.current}")`,
        ...dims.map((d) => c.v[d] ?? '-'),
        expN,
        shown,
        read,
        expIds,
        wrong,
        missing,
        sent,
      ];
      await this.step(`${sec.login}: filter case ${no} - ${label}`, async () => {
        const rows = (groups[c.group] ??= []);
        try {
          await list.resetFilters();
          await list.chooseRange(c.range === 'previous' ? this.cfg.dateRanges.previous : this.cfg.dateRanges.current);
          await choose(c.v);
          const sent = await list.applyFilters();
          const got = await list.readAll();
          const expected = c.refRows.filter((r) => matches(r, c.v));
          const wrong = got.rows.filter((r) => !matches(r, c.v) || (c.range === 'previous' && !(r.reportingDate >= prev.from && r.reportingDate <= prev.to)));
          const missing = expected.filter((e) => !got.rows.some((g) => g.sowId === e.sowId));
          const ok = got.rows.length === expected.length && got.total === expected.length && !wrong.length && !missing.length && !got.problems.length;
          rows.push({
            cells: cells(String(got.total), `${got.rows.length} over ${got.pages} page(s)`, short(wrong.map((r) => `${r.sowId} (${r.plant}, ${r.lane1}${r.lane2 ? '/' + r.lane2 : ''}, ${r.status})`), 5), short(missing.map((r) => r.sowId)), sent, short(expected.map((r) => r.sowId)), c.v.status && this.cfg.statusOptionBucket[c.v.status] === 'approved' ? `${expected.length} (${approvedSplit(expected)})` : String(expected.length)),
            ok,
            why: `Case ${no} (${label}): expected ${expected.length} SOW(s), the SOW List shows ${got.total} (${got.rows.length} read)` +
              `${wrong.length ? `; shown but not matching: ${short(wrong.map((r) => r.sowId))}` : ''}${missing.length ? `; expected but missing: ${short(missing.map((r) => r.sowId))}` : ''}` +
              `${got.problems.length ? `; ${got.problems.join('; ')}` : ''}; sent to the server: ${sent}`,
          });
        } catch (e) {
          rows.push({ cells: cells('(error)', '-', '-', '-', '-', '-', '-'), ok: false, why: `Case ${no} (${label}): ${(e instanceof Error ? e.message : String(e)).split('\n')[0]}` });
          await page.keyboard.press('Escape').catch(() => undefined);
          await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => undefined);
          await list.open().catch(() => undefined);
        }
      });
    }
    const caseColumns = ['#', 'Applied filters', 'Date range', ...dims.map((d) => DIM_TEXT[d]), 'Expected SOWs', 'SOW List shows', 'Rows read', 'Expected SOW IDs', 'Shown but not matching', 'Expected but missing', 'Filter sent to the server'];
    const how = `Each case: Reset, choose the date range and the filters, then click Apply; every page of the result is read. Expected = the SOWs of the reference list that match ALL chosen filters ("-" = filter not used). Lane matches Lane 1 or Lane 2; Approved includes "Updated and Approved"; Trailer Number = contains the text.`;
    const order = ['Single filter', ...subsets.map((s) => `${s.length} filters combined`), 'Last Month'];
    const groupNames = [...new Set(order)].filter((g) => groups[g]?.length);
    // Overview: one line per group.
    sec.tables.push({
      title: '4. Filter cases - overview',
      formula: `${cases.length} cases: every filter on its own, every combination of ${dims.map((d) => DIM_TEXT[d]).join(', ')} (2 to ${dims.length} filters together, ${subsets.length} combinations), and ${this.cfg.dateRanges.previous} with each filter and with all of them.`,
      columns: ['Group', 'Cases', 'Passed', 'Failed', 'Failed cases', 'Status'],
      rows: groupNames.map((g) => {
        const r = groups[g];
        const failed = r.filter((x) => !x.ok);
        return { cells: [g, String(r.length), String(r.length - failed.length), String(failed.length), failed.map((x) => `#${x.cells[0]}`).join(', ') || '-', failed.length ? 'FAILED' : 'PASS'], ok: !failed.length };
      }),
      info: true,
    });
    groupNames.forEach((g, i) => {
      sec.tables.push({ title: `4.${i + 1} ${g}`, formula: how, columns: caseColumns, rows: groups[g] });
    });

    // Apply is mandatory: choosing filters alone must not change the list; only the Apply button does.
    await this.step(`${sec.login}: filters change the list only after Apply`, () =>
      this.guard(sec, 'Apply button', async () => {
        await list.resetFilters();
        const before = await list.showing();
        const beforeIds = (await list.pageRows()).map((r) => r.sowId).join(', ');
        let calls = 0;
        const count = (r: { url(): string }) => {
          if (/getSOWReportListForWeb/i.test(r.url())) calls++;
        };
        page.on('request', count);
        const status = this.cfg.statusOptions[kind].find((o) => (ref.rows.filter((r) => r.bucket === this.cfg.statusOptionBucket[o]).length !== ref.rows.length)) ?? this.cfg.statusOptions[kind][0];
        await list.chooseRange(this.cfg.dateRanges.previous);
        await list.choose(f.status, status);
        await page.keyboard.press('Escape').catch(() => undefined);
        await page.waitForTimeout(3_000);
        page.off('request', count);
        const after = await list.showing();
        const afterIds = (await list.pageRows()).map((r) => r.sowId).join(', ');
        // Every page before Apply: moving to the next page must not apply the filter that was only chosen.
        const paged = await list.readAll();
        const wantIds = new Set(ref.rows.map((r) => r.sowId));
        const pagedIds = new Set(paged.rows.map((r) => r.sowId));
        const lost = [...wantIds].filter((x) => !pagedIds.has(x));
        const extra = [...pagedIds].filter((x) => !wantIds.has(x));
        const short = (l: string[]) => (l.length ? l.slice(0, 8).join(', ') + (l.length > 8 ? ` (+${l.length - 8} more)` : '') : '-');
        const sent = await list.applyFilters();
        const applied = await list.showing();
        const appliedIds = (await list.pageRows()).map((r) => r.sowId).join(', ');
        const changed = applied.total !== before.total || appliedIds !== beforeIds;
        sec.tables.push({
          title: '5. Apply button is mandatory',
          formula: `Chosen without Apply: Previous month: ${prev.name} ("${this.cfg.dateRanges.previous}") + Status = ${status}. Until Apply is clicked the list must stay the default (Current month: ${cur.name}, ${ref.rows.length} SOWs) on every page, also when moving to the next page.`,
          columns: ['What', 'Expected', 'Shown'],
          rows: [
            { cells: ['Request to the server before Apply', '0', String(calls)], ok: calls === 0, why: `${calls} list request(s) sent before Apply was clicked` },
            { cells: ['SOW List count before Apply', String(before.total), String(after.total)], ok: after.total === before.total, why: `count ${after.total} before Apply, ${before.total} with no filter` },
            { cells: ['Rows on page 1 before Apply', beforeIds || '(none)', afterIds || '(none)'], ok: afterIds === beforeIds, why: 'rows on page 1 changed before Apply was clicked' },
            { cells: ['All pages before Apply (Next)', `${wantIds.size} SOWs of ${cur.name}`, `${paged.rows.length} rows over ${paged.pages} page(s); footer ${paged.total}`], ok: !lost.length && !extra.length && !paged.problems.length, why: `moving through the pages before Apply already filtered the list: ${paged.rows.length} rows read, footer says ${paged.total}; default SOWs missing ${short(lost)}; SOWs not in the default list ${short(extra)}${paged.problems.length ? `; ${paged.problems.join('; ')}` : ''}` },
            { cells: ['After Apply', `list reloads with the filter (${sent})`, `${applied.total} SOWs`], ok: sent !== '(no filter sent)' && (changed || applied.total === 0 || before.total === 0), why: `after Apply: ${applied.total} SOWs (before ${before.total}), sent ${sent}` },
          ],
        });
      }),
    );

    // Reset: every filter cleared and the default records shown again (no Apply needed).
    await this.step(`${sec.login}: Reset shows the default records`, () =>
      this.guard(sec, 'Reset', async () => {
        await list.chooseRange(this.cfg.dateRanges.previous);
        await list.choose(f.status, this.cfg.statusOptions[kind][0]);
        await list.applyFilters();
        await list.resetFilters();
        const total = (await list.showing()).total;
        const date = await list.dateRange();
        const boxes: DashRow[] = [];
        for (const [key, name] of Object.entries(f)) {
          if (!(await list.hasDropdown(name))) continue;
          const text = await list.dropdownText(name);
          boxes.push({ cells: [`${key[0].toUpperCase()}${key.slice(1)} filter`, '"Select ..." (nothing chosen)', text], ok: /^\s*select\b/i.test(text), why: `${key} filter shows "${text}" after Reset` });
        }
        const trailer = ((await list.trailerSearch().inputValue().catch(() => '')) || '').trim();
        const rows = await list.readAll();
        const want = new Set(ref.rows.map((r) => r.sowId));
        const got = new Set(rows.rows.map((r) => r.sowId));
        const extra = [...got].filter((x) => !want.has(x));
        const missing = [...want].filter((x) => !got.has(x));
        const fmt = (l: string[]) => (l.length ? l.slice(0, 8).join(', ') + (l.length > 8 ? ` (+${l.length - 8})` : '') : '-');
        sec.tables.push({
          title: '6. Reset',
          formula: `Reset alone (no Apply) must clear every filter and show the default list: ${cur.name}, every status, every page. Expected records = the ${cur.name} list read above.`,
          columns: ['What', 'Expected', 'Shown'],
          rows: [
            { cells: ['SOW List count', String(defaultTotal), String(total)], ok: total === defaultTotal, why: `after Reset ${total} SOWs, default ${defaultTotal}` },
            { cells: ['Records (all pages)', `${want.size} SOWs of ${cur.name}`, `${got.size} read over ${rows.pages} page(s)`], ok: !extra.length && !missing.length && !rows.problems.length, why: `after Reset: not in the default list ${fmt(extra)}; default records missing ${fmt(missing)}${rows.problems.length ? `; ${rows.problems.join('; ')}` : ''}` },
            { cells: ['Records not in the default list', '-', fmt(extra)], ok: !extra.length, why: `extra after Reset: ${fmt(extra)}` },
            { cells: ['Default records missing', '-', fmt(missing)], ok: !missing.length, why: `missing after Reset: ${fmt(missing)}` },
            { cells: ['Date box', '(empty = current month)', date || '(empty)'], ok: !date, why: `date box "${date}" after Reset` },
            ...boxes,
            { cells: ['Trailer Number search', '(empty)', trailer || '(empty)'], ok: !trailer, why: `Trailer Number search "${trailer}" after Reset` },
          ],
        });
      }),
    );
    sec.title = `${sec.login} - SOW List filters`;
    this.close(sec, who);
  }
}
