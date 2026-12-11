import * as fs from 'node:fs';
import { COMBO_SCRIPT, COMBO_STYLE, comboAnchor, comboDetail, comboOverview, type CombinationRunData } from './combinationHtml';
import { ulipLink, ulipModal, type UlipView } from './ulipView';
import { SOW_DASH_STYLE, sowDashBlock, type DashReport } from './sowDashboardHtml';

/** One test.step; children = its own test.steps, actions = the Playwright actions (click, fill, ...) done in it. */
export interface StepInfo {
  title: string;
  durationMs: number;
  failed: boolean;
  children?: StepInfo[];
  actions?: { title: string; failed: boolean }[];
}

/** What the report needs to know about one finished test, independent of where it came from (reporter API or results.json). */
export interface RunInfo {
  title: string;
  file: string;
  status: 'passed' | 'failed' | 'timedOut' | 'skipped' | 'interrupted';
  durationMs: number;
  errorMessage?: string;
  annotations: { type: string; description?: string }[];
  attachments: { name: string; path?: string }[];
  steps: StepInfo[];
}

export type Outcome = 'passed' | 'failed' | 'pending';

export interface ReportRow {
  company: string;
  role: string;
  scenarioId: string;
  /** Clear report title (annotation "reportTitle"), e.g. "SOW-I2679 - Filters". */
  reportTitle?: string;
  outcome: Outcome;
  durationMs: number;
  indentId?: string;
  lrNumber?: string;
  tripNumber?: string;
  referenceNumber?: string;
  customer?: string;
  consignor?: string;
  consignee?: string;
  service?: string;
  pickup?: string;
  vehicleType?: string;
  vehicleCount?: string;
  steps: StepInfo[];
  /** Create Indent BA / Driver / GPS / Vehicle combination runs: every combination with its Indent / LR / Trip and ULIP. */
  combinations?: CombinationRunData;
  failedStep?: string;
  failure?: string;
  /** Screenshot taken where the test failed, embedded as a data URI. Only set for failed test cases. */
  screenshot?: string;
  /** One screenshot per failed check (taken when it was logged as FAIL), with the failure text. */
  failShots?: { role: string; label: string; src: string }[];
  /** Assign Driver & BA details (annotations "assign.<name>"); only set for assignment tests. */
  assignment?: [string, string][];
  /** I2679 SOW details (annotations "sow.<name>"); only set for SOW tests. */
  sow?: [string, string][];
  /** I2679: every SOW created in the test with its data, the Operations Manager's action and all validations. */
  sowRecords?: SowReportRecord[];
  /** I2679: SOW Dashboard / SOW List filter checks (attachments "SOW Dashboard report" / "SOW List Filters report"). */
  sowDash?: DashReport[];
  /** I2679: logins used (annotation "login": "<who> | <BA name> | <User ID>"). The password is never stored. */
  logins?: { who: string; name: string; userId: string }[];
  /** ULIP checks read from the portal popup in Assign Driver & BA (opened from the "View ULIP checks" link). */
  ulip?: UlipView;
  pendingReason?: string;
}

/** Shape of the sow-<id>.json files written by pages/flows/SowFlow.ts (only what the report shows). */
export interface SowReportRecord {
  sowId: string;
  createdBy: string;
  baLogin?: string;
  baName?: string;
  plant?: string;
  trailerNumber?: string;
  trailerType?: string;
  lane1?: string;
  lane2?: string;
  reportingDate?: string;
  timeSlot?: string;
  driver?: string;
  gpsDevice?: string;
  simTracking?: string;
  /** GPS Device / SIM Tracking read on each form (filled from the Trailer Number, must be read-only). */
  tracking?: { at: string; trailer: string; gps: string; sim: string; gpsEditable: boolean; simEditable: boolean }[];
  savedMessage?: string;
  action?: string;
  actionMessage?: string;
  notes?: string[];
  entered?: Partial<Record<'plant' | 'trailerNumber' | 'trailerType' | 'lane1' | 'lane2' | 'reportingDate' | 'timeSlot' | 'driver', string>>;
  scenario?: string;
  expectedStatus?: string;
  status?: string;
  remarks?: string;
  changes?: Record<string, string> | { field: string; before: string; after: string }[];
  /** BA's own edit while Pending (created -> modified) and the data after it. */
  baChanges?: { field: string; before: string; after: string }[];
  baModified?: Partial<Record<'plant' | 'trailerNumber' | 'trailerType' | 'lane1' | 'lane2' | 'reportingDate' | 'timeSlot' | 'driver', string>>;
  checks?: { at: string; field: string; expected: string; shown: string; ok: boolean }[];
}

const COMPANY_NAME: Record<string, string> = { inbound: 'Inbound', outbound: 'Outbound', mll: 'MLL' };
const ANSI = /\u001b\[[0-9;]*m/g;
const HOOK_STEPS = /^(before|after) hooks$|^fixture:|^worker cleanup|^attach |^browser|^page\.|^locator\.|^expect|^waiting/i;

const note = (i: RunInfo, type: string) => i.annotations.find((a) => a.type === type)?.description;
/** Last annotation whose type is `type` or `<role>: type`, without the trailing " (Indent <id>)". */
const fromNote = (i: RunInfo, type: string): string | undefined => {
  const hit = [...i.annotations].reverse().find((a) => a.type === type || a.type.endsWith(`: ${type}`))?.description;
  return hit?.replace(/\s*\(Indent [^)]*\)\s*$/, '').trim() || undefined;
};

const ASSIGN_LABELS: Record<string, string> = { trip: 'Trip', createdBy: 'Created By', assignedBy: 'Assigned By', direction: 'Direction', ba: 'BA', driver: 'Driver', vehicle: 'Vehicle', gpsType: 'GPS / SIM', gpsDevice: 'GPS Device', challan: 'Submit notification', ulip: 'ULIP validation', hover: 'Assignment hover details', dispatch: 'Trip dispatch', result: 'Assignment result' };
/** Last value of each "assign.<name>" annotation, in report order. */
const SOW_LABELS: Record<string, string> = { sowId: 'SOW ID', createdBy: 'Created By', reporting: 'Reporting Date & Time', opsEdit: 'Edited by Operations', baEdit: 'Edited by BA', action: 'Action' };

function sowOf(i: RunInfo): [string, string][] | undefined {
  const rows = Object.entries(SOW_LABELS).flatMap(([k, label]) => {
    // Every distinct value (e.g. one SOW per BA when two BAs create), in order.
    const all = [...new Set(i.annotations.filter((a) => a.type === `sow.${k}`).map((a) => a.description ?? '').filter(Boolean))];
    const v = k === 'action' ? all.at(-1) : all.join(' ; ');
    return v ? [[label, v] as [string, string]] : [];
  });
  return rows.length ? rows : undefined;
}

function assignmentOf(i: RunInfo): [string, string][] | undefined {
  const rows = Object.entries(ASSIGN_LABELS).flatMap(([k, label]) => {
    const v = [...i.annotations].reverse().find((a) => a.type === `assign.${k}`)?.description;
    return v ? [[label, v] as [string, string]] : [];
  });
  return rows.length ? rows : undefined;
}

/** Turns one finished test into one report row. Reads the scenario-data attachment for the business values. */
export function toRow(info: RunInfo): ReportRow {
  let data: Record<string, unknown> = {};
  const att = info.attachments.find((a) => /^scenario-data/.test(a.name) && a.path && fs.existsSync(a.path));
  if (att?.path) {
    try {
      data = JSON.parse(fs.readFileSync(att.path, 'utf8'));
    } catch {
      /* unreadable attachment: the row simply has no business values */
    }
  }
  const str = (k: string) => (data[k] === undefined || data[k] === null || data[k] === '' ? undefined : String(data[k]));

  const suite = note(info, 'company') ?? /[\\/](inbound|outbound|mll)[\\/]/i.exec(info.file)?.[1]?.toLowerCase() ?? 'unknown';
  const role = note(info, 'loggedInAs') ?? (info.title.startsWith('Operations Manager') ? 'Operations Manager' : 'Customer');
  const skipReason = info.annotations.find((a) => a.type === 'skip')?.description;
  const outcome: Outcome = info.status === 'passed' ? 'passed' : info.status === 'skipped' ? 'pending' : 'failed';

  const steps = info.steps.filter((s) => !HOOK_STEPS.test(s.title));
  const failedStep = steps.find((s) => s.failed)?.title;
  const message = (info.errorMessage ?? '').replace(ANSI, '').trim();
  const failure = message ? message.split('\n').filter((l) => l.trim()).slice(0, 6).join('\n') : undefined;
  // The screenshot the framework takes of each open page when a test fails (screenshot-<role>); never for passed tests.
  let screenshot: string | undefined;
  if (outcome === 'failed') {
    const shot = [...info.attachments].reverse().find((a) => /screenshot/i.test(a.name) && !a.name.startsWith('fail-screenshot | ') && a.path && /\.(png|jpe?g)$/i.test(a.path) && fs.existsSync(a.path));
    if (shot?.path && fs.statSync(shot.path).size <= 8 * 1024 * 1024) {
      screenshot = `data:image/${/\.png$/i.test(shot.path) ? 'png' : 'jpeg'};base64,${fs.readFileSync(shot.path).toString('base64')}`;
    }
  }

  const failShots = info.attachments
    .filter((a) => a.name.startsWith('fail-screenshot | ') && a.path && fs.existsSync(a.path) && fs.statSync(a.path).size <= 8 * 1024 * 1024)
    .map((a) => {
      const [, who, ...rest] = a.name.split(' | ');
      return { role: who, label: rest.join(' | '), src: `data:image/jpeg;base64,${fs.readFileSync(a.path!).toString('base64')}` };
    });

  let combinations: CombinationRunData | undefined;
  const comboAtt = info.attachments.find((a) => a.name === 'combination-results' && a.path && fs.existsSync(a.path));
  if (comboAtt?.path) {
    try {
      combinations = JSON.parse(fs.readFileSync(comboAtt.path, 'utf8'));
    } catch {
      /* unreadable: the report simply has no combination tables */
    }
  }

  let ulip: UlipView | undefined;
  const ulipAtt = info.attachments.find((a) => a.name === 'ulip-view' && a.path && fs.existsSync(a.path));
  if (ulipAtt?.path) {
    try {
      ulip = JSON.parse(fs.readFileSync(ulipAtt.path, 'utf8'));
    } catch {
      /* unreadable: no ULIP link */
    }
  }

  const sowRecords: SowReportRecord[] = [];
  for (const a of info.attachments.filter((x) => /^SOW \d+ details$/.test(x.name) && x.path && fs.existsSync(x.path))) {
    try {
      sowRecords.push(JSON.parse(fs.readFileSync(a.path!, 'utf8')));
    } catch {
      /* unreadable: left out of the SOW table */
    }
  }

  const sowDash: DashReport[] = [];
  for (const a of info.attachments.filter((x) => /^SOW (Dashboard|List Filters|Upload|Reports Export|Menu Access|API|Negative cases) report$/.test(x.name) && x.path && fs.existsSync(x.path))) {
    try {
      sowDash.push(JSON.parse(fs.readFileSync(a.path!, 'utf8')));
    } catch {
      /* unreadable: left out of the report */
    }
  }

  return {
    company: COMPANY_NAME[suite] ?? suite,
    combinations,
    sowRecords: sowRecords.length ? sowRecords : undefined,
    sowDash: sowDash.length ? sowDash : undefined,
    logins: (() => {
      const list = info.annotations.filter((a) => a.type === 'login' && a.description).map((a) => {
        const [who = '', name = '', userId = ''] = a.description!.split(' | ');
        return { who, name, userId };
      });
      return list.length ? list : undefined;
    })(),
    ulip,
    role,
    scenarioId: note(info, 'scenarioId') ?? info.title,
    reportTitle: note(info, 'reportTitle'),
    outcome,
    durationMs: info.durationMs,
    indentId: str('indentId'),
    // The scenario-data attachment is a snapshot taken at Submit (before LR / Trip exist), so fall back to the annotations
    // published after the LR Details step ("<number> (Indent <id>)").
    lrNumber: str('lrNumber') ?? fromNote(info, 'lrNumber'),
    tripNumber: str('tripNumber') ?? fromNote(info, 'tripNumber'),
    referenceNumber: str('referenceNumber'),
    customer: str('customer'),
    consignor: str('consignor'),
    consignee: str('consignee'),
    service: str('service'),
    pickup: [str('pickupDate'), str('pickupTime')].filter(Boolean).join(' ') || undefined,
    vehicleType: str('vehicleType'),
    vehicleCount: str('vehicleCount'),
    steps,
    failedStep,
    failure: outcome === 'failed' ? failure : undefined,
    screenshot,
    failShots: failShots.length ? failShots : undefined,
    assignment: assignmentOf(info),
    sow: sowOf(info),
    pendingReason: outcome === 'pending' ? (skipReason ?? 'skipped') : undefined,
  };
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const secs = (ms: number) => (ms >= 60_000 ? `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s` : `${(ms / 1000).toFixed(1)}s`);
const LABEL: Record<Outcome, string> = { passed: 'Passed', failed: 'Failed', pending: 'Pending data' };

/** Donut chart as inline SVG. */
function donut(counts: Record<Outcome, number>, what = 'test cases'): string {
  const total = counts.passed + counts.failed + counts.pending;
  const r = 52;
  const c = 2 * Math.PI * r;
  let offset = 0;
  const arcs = (['passed', 'failed', 'pending'] as Outcome[])
    .filter((k) => counts[k] > 0)
    .map((k) => {
      const len = (counts[k] / total) * c;
      const el = `<circle class="arc ${k}" cx="70" cy="70" r="${r}" stroke-dasharray="${len} ${c - len}" stroke-dashoffset="${-offset}"/>`;
      offset += len;
      return el;
    })
    .join('');
  const pct = total ? Math.round((counts.passed / total) * 100) : 0;
  return `<svg viewBox="0 0 140 140" class="donut" role="img" aria-label="${counts.passed} of ${total} ${what} passed">
    <circle class="track" cx="70" cy="70" r="${r}"/>${arcs}
    <text x="70" y="68" class="d-big" text-anchor="middle">${pct}%</text>
    <text x="70" y="88" class="d-small" text-anchor="middle">passed</text></svg>`;
}

/** Stacked horizontal bar per company. */
function companyBars(rows: ReportRow[]): string {
  const companies = ['Inbound', 'Outbound', 'MLL'].filter((c) => rows.some((r) => r.company === c));
  return companies
    .map((c) => {
      const mine = rows.filter((r) => r.company === c);
      const n = (o: Outcome) => mine.filter((r) => r.outcome === o).length;
      const seg = (o: Outcome) => (n(o) ? `<span class="seg ${o}" style="flex:${n(o)}" title="${LABEL[o]}: ${n(o)}">${n(o)}</span>` : '');
      return `<div class="crow"><div class="cname" style="color:${COMPANY_COLOR[c] ?? 'inherit'}">${esc(c)}</div><div class="cbar">${seg('passed')}${seg('failed')}${seg('pending')}</div><div class="ccount">${mine.length} test case${mine.length === 1 ? '' : 's'}</div></div>`;
    })
    .join('');
}

const PALETTE = ['#2563eb', '#7c3aed', '#db2777', '#ea580c', '#ca8a04', '#16a34a', '#0891b2', '#4f46e5', '#c026d3', '#0d9488'];
const COMPANY_COLOR: Record<string, string> = { Inbound: '#2563eb', Outbound: '#7c3aed', MLL: '#0d9488' };
const stepColor = (s: { failed: boolean }, i: number) => (s.failed ? '#d92d20' : PALETTE[i % PALETTE.length]);

/** "yyyy-MM-dd HH-mm-ss" (no characters Windows forbids in file names). */
export function stamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
}

/** Report title: "Inbound - Create Indent_Customer Login"; SOW tests: "SOW - I2679_TC01". */
const flowTitle = (row: ReportRow) => (row.reportTitle ? row.reportTitle : row.company === 'SOW' ? `SOW - ${row.scenarioId}` : `${row.company} - Create Indent_${row.role} Login`);
/** File name: the title plus the test case (several test cases can share one title, e.g. the filter tests). */
const fileTitle = (row: ReportRow) => (row.reportTitle ? `${row.reportTitle} - ${(/TC\d+[A-Z_]*$/i.exec(row.scenarioId)?.[0] ?? row.scenarioId)}` : flowTitle(row));

/** e.g. "Inbound - Create Indent_Customer Login - 2026-10-30 16-25-10.html" */
export function reportFileName(row: ReportRow, startedAt: Date): string {
  return `${fileTitle(row)} - ${stamp(startedAt)}.html`;
}

/** Donut showing how the run time was spread over the steps, one colour per step. */
function timeDonut(row: ReportRow): string {
  const total = row.steps.reduce((a, s) => a + s.durationMs, 0);
  if (!total) return '';
  const r = 52;
  const c = 2 * Math.PI * r;
  let offset = 0;
  const arcs = row.steps
    .map((st, i) => {
      const len = (st.durationMs / total) * c;
      const el = `<circle cx="70" cy="70" r="${r}" fill="none" stroke="${stepColor(st, i)}" stroke-width="16" stroke-dasharray="${len} ${c - len}" stroke-dashoffset="${-offset}"><title>${esc(st.title)}: ${secs(st.durationMs)}</title></circle>`;
      offset += len;
      return el;
    })
    .join('');
  return `<svg viewBox="0 0 140 140" class="donut" role="img" aria-label="Time spent per step"><circle class="track" cx="70" cy="70" r="${r}"/>${arcs}
    <text x="70" y="68" class="d-big" text-anchor="middle" style="font-size:18px">${secs(total)}</text><text x="70" y="86" class="d-small" text-anchor="middle">total</text></svg>`;
}

/** Sub-steps and actions of a step, nested; click a step to open it. */
function subSteps(st: StepInfo): string {
  const kids = (st.children ?? [])
    .map((c) => {
      const inner = (c.children?.length || c.actions?.length) ? subSteps(c) : '';
      const line = `<span class="${c.failed ? 'bad' : 'ok'}">${c.failed ? '&#10007;' : '&#10003;'}</span> ${esc(c.title)} <span class="stime">${secs(c.durationMs)}</span>`;
      return inner ? `<li><details class="ss"><summary>${line}</summary>${inner}</details></li>` : `<li>${line}</li>`;
    })
    .join('');
  const acts = (st.actions ?? []).map((a) => `<li class="act${a.failed ? ' bad' : ''}">${esc(a.title)}</li>`).join('');
  return `${kids ? `<ol class="sub">${kids}</ol>` : ''}${acts ? `<div class="acts"><b>Actions</b><ol>${acts}</ol></div>` : ''}`;
}

function timeline(row: ReportRow): string {
  if (!row.steps.length) return '<p class="muted">No steps were executed.</p>';
  const max = Math.max(...row.steps.map((s) => s.durationMs), 1);
  const bars = row.steps
    .map((s, i) => {
      const bar = `<div class="step"><span class="sname"><i class="dot" style="background:${stepColor(s, i)}"></i>${esc(s.title)}</span><span class="sbar"><i style="width:${Math.max(2, (s.durationMs / max) * 100)}%;background:${stepColor(s, i)}"></i></span><span class="stime">${secs(s.durationMs)}</span></div>`;
      return s.children?.length || s.actions?.length ? `<details class="sx"><summary>${bar}</summary><div class="sxb">${subSteps(s)}</div></details>` : bar;
    })
    .join('');
  return `<div class="tl"><div class="tld">${timeDonut(row)}</div><div class="steps">${bars}<p class="muted" style="font-size:12px">Click a step to see its steps and actions.</p></div></div>`;
}

/** Combination runs: overview table (Trip number opens the detail tables) + one detail table per combination. */
function combinationsBlock(row: ReportRow): string {
  const d = row.combinations;
  if (!d?.results?.length) return '';
  return `<h4>Combinations - click a Trip number (or Test ID) to open its details</h4>${comboOverview(d)}
    <h4>Details per combination / trip</h4>${[...d.results].sort((a, b) => a.combo.no - b.combo.no).map((r) => comboDetail(r, d)).join('')}`;
}

function field(label: string, value?: string): string {
  return `<div class="f"><span>${esc(label)}</span><b>${value ? esc(value) : '<em>-</em>'}</b></div>`;
}

/** PASS when the SOW ends with its expected status and none of its validations failed. */
function sowResult(r: SowReportRecord): { ok: boolean; why: string } {
  const k = (t: string) => t.toLowerCase().replace(/&/g, 'and').replace(/[^a-z]/g, '');
  const shown = r.status ?? 'Pending';
  const failed = (r.checks ?? []).filter((c) => !c.ok);
  if (r.expectedStatus && k(r.expectedStatus) !== k(shown)) return { ok: false, why: `Status shown "${shown}", expected "${r.expectedStatus}"` };
  if (failed.length) return { ok: false, why: `${failed.length} check(s) failed: ${failed.map((c) => c.field).join(', ')}` };
  return { ok: true, why: `All ${(r.checks ?? []).length} checks passed` };
}

/** Changes made by the Operations Manager, old -> new (older records stored them as { field: "old -> new" }). */
function sowChanges(r: SowReportRecord): { field: string; before: string; after: string }[] {
  if (Array.isArray(r.changes)) return r.changes;
  return Object.entries(r.changes ?? {}).map(([field, v]) => {
    const [before = '', after = ''] = String(v).split(' -> ');
    return { field, before, after };
  });
}

/** Long text (the 500-character rejection reason) shortened for the report. */
const shortText = (t?: string, n = 90): string => (!t ? '-' : t.length > n ? `${t.slice(0, n)}... (${t.length} characters)` : t);

/** Checks of an SOW in the order they were made, grouped by screen; a screen checked again later is its own group. */
function sowGroups(list: NonNullable<SowReportRecord['checks']>): { name: string; items: typeof list }[] {
  const groups: { at: string; items: typeof list }[] = [];
  for (const c of list) {
    const last = groups.at(-1);
    if (last && last.at === c.at) last.items.push(c);
    else groups.push({ at: c.at, items: [c] });
  }
  const seen: Record<string, number> = {};
  return groups.map((g) => {
    seen[g.at] = (seen[g.at] ?? 0) + 1;
    const total = groups.filter((x) => x.at === g.at).length;
    return { name: total > 1 ? `${g.at} (${seen[g.at] === 1 ? 'before' : 'after'} the action)` : g.at, items: g.items };
  });
}

/**
 * I2679 SOW report: a summary tile per SOW (donut, PASS / FAILED, reason), then one section per SOW ID:
 * 1. Data (entered by the BA, and after the Operations Manager's update: old -> new), 2. Operations Manager action,
 * 3. Result (donut, failed checks, checks per screen) and every check (collapsed).
 */
function sowBlock(recs: SowReportRecord[]): string {
  const all = recs.flatMap((r) => r.checks ?? []);
  const okSows = recs.filter((r) => sowResult(r).ok).length;
  const okChecks = all.filter((c) => c.ok).length;
  const pill = (ok: boolean) => `<span class="sw-pill ${ok ? 'ok' : 'ko'}">${ok ? 'PASS' : 'FAILED'}</span>`;

  const tiles = recs
    .map((r, i) => {
      const res = sowResult(r);
      const list = r.checks ?? [];
      const passed = list.filter((c) => c.ok).length;
      return `<a class="sw-tile ${res.ok ? 'ok' : 'ko'}" href="#sow-${esc(r.sowId)}">
        <div class="sw-tile-d">${donut({ passed, failed: list.length - passed, pending: 0 }, 'checks')}</div>
        <div><div class="sw-tile-t">SOW ${i + 1} &middot; ID ${esc(r.sowId)}</div><div class="sw-tile-s">Planned: ${esc(r.scenario ?? 'Created')} &middot; Shown: ${esc(r.status ?? 'Pending')}</div>
        ${pill(res.ok)}<div class="sw-tile-w">${esc(res.ok ? `${passed} of ${list.length} checks passed` : res.why)}</div></div></a>`;
    })
    .join('');
  const summary = `<div class="sw-sum"><div class="sw-sum-h">${recs.length} SOWs: <b class="sw-p">${okSows} PASS</b> &middot; <b class="sw-f">${recs.length - okSows} FAILED</b>
    <span class="sw-mut">&nbsp;|&nbsp; ${okChecks} of ${all.length} checks passed</span></div><div class="sw-tiles">${tiles}</div></div>`;

  const sections = recs
    .map((r, i) => {
      const res = sowResult(r);
      const list = r.checks ?? [];
      const failed = list.filter((c) => !c.ok);
      const ch = sowChanges(r);
      const updated = ch.length > 0;
      // GPS Device / SIM Tracking per form: created (BA Create), modified (BA Edit), after the Operations Manager's update.
      type Tr = NonNullable<SowReportRecord['tracking']>[number];
      const tr = r.tracking ?? [];
      const tCreate = tr.find((t) => /create sow form/i.test(t.at));
      const tBa = tr.find((t) => /edit sow form/i.test(t.at) && !/operations manager/i.test(t.at));
      const tOm = tr.find((t) => /operations manager/i.test(t.at));
      const gpsTxt = (t?: Tr) => (t ? `${t.gps || '(empty - no GPS for this trailer)'}${t.gpsEditable ? '  [EDITABLE]' : '  (read-only)'}` : undefined);
      const simTxt = (t?: Tr) => (t ? `${t.sim}${t.simEditable ? '  [EDITABLE]' : '  (read-only)'}` : undefined);
      const e: Partial<Record<string, string>> = {
        ...(r.entered ?? {}),
        gpsDevice: gpsTxt(tCreate) ?? (r.entered ? undefined : r.gpsDevice),
        simTracking: simTxt(tCreate) ?? (r.entered ? undefined : r.simTracking),
      };
      const curGps = gpsTxt(tOm ?? tBa ?? tCreate) ?? r.gpsDevice;
      const curSim = simTxt(tOm ?? tBa ?? tCreate) ?? r.simTracking;
      const before = (label: string, cur?: string) => ch.find((c) => c.field.toLowerCase() === label.toLowerCase())?.before ?? cur;
      const data: [string, string | undefined, string | undefined][] = [
        ['Plant', e.plant ?? r.plant, r.plant],
        ['Trailer Number', e.trailerNumber ?? before('Trailer Number', r.trailerNumber), r.trailerNumber],
        ['Trailer Type', e.trailerType ?? before('Trailer Type', r.trailerType), r.trailerType],
        ['Lane 1', e.lane1 ?? before('Lane 1', r.lane1), r.lane1],
        ['Lane 2', e.lane2 ?? before('Lane 2', r.lane2), r.lane2],
        ['Reporting Date', e.reportingDate ?? before('Reporting Date', r.reportingDate), r.reportingDate],
        ['Time Slot', e.timeSlot ?? before('Time Slot', r.timeSlot), r.timeSlot],
        ['Driver', e.driver ?? before('Driver', r.driver), r.driver],
        ['GPS Device', e.gpsDevice ?? curGps, curGps],
        ['SIM Tracking', e.simTracking ?? curSim, curSim],
      ];
      // Created by the BA | Modified by the BA (own edit while Pending) | After the Operations Manager's update.
      const FIELD_KEY: Record<string, string> = { Plant: 'plant', 'Trailer Number': 'trailerNumber', 'Trailer Type': 'trailerType', 'Lane 1': 'lane1', 'Lane 2': 'lane2', 'Reporting Date': 'reportingDate', 'Time Slot': 'timeSlot', Driver: 'driver', 'GPS Device': 'gpsDevice', 'SIM Tracking': 'simTracking' };
      const m: Partial<Record<string, string>> | undefined = r.baModified ? { ...r.baModified, gpsDevice: gpsTxt(tBa ?? tCreate), simTracking: simTxt(tBa ?? tCreate) } : undefined;
      const mOf = (f: string): string | undefined => m?.[FIELD_KEY[f]];
      const tag = (a?: string, b?: string) => ((a ?? '') === (b ?? '') ? '<span class="sw-mut">same</span>' : '<b>changed</b>');
      const dataTable = m
        ? `<table class="sw-t"><tr><th>Field</th><th>Created by the BA</th><th>Modified by the BA</th><th></th>${updated ? "<th>After the Operations Manager's update</th><th></th>" : ''}</tr>${data
            .map(([f, , n]) => {
              const c0 = e[FIELD_KEY[f]];
              const c1 = mOf(f);
              const chg = (c0 ?? '') !== (c1 ?? '') || (updated && (c1 ?? '') !== (n ?? ''));
              return `<tr class="${chg ? 'sw-chg' : ''}"><td>${esc(f)}</td><td>${esc(c0 ?? '-')}</td><td>${esc(c1 ?? '-')}</td><td>${tag(c0, c1)}</td>${updated ? `<td>${esc(n ?? '-')}</td><td>${tag(c1, n)}</td>` : ''}</tr>`;
            })
            .join('')}</table>`
        : updated
        ? `<table class="sw-t"><tr><th>Field</th><th>Entered by the BA (old)</th><th>After the Operations Manager's update (new)</th><th></th></tr>${data
            .map(([f, o, n]) => {
              const same = (o ?? '') === (n ?? '');
              return `<tr class="${same ? '' : 'sw-chg'}"><td>${esc(f)}</td><td>${esc(o ?? '-')}</td><td>${esc(n ?? '-')}</td><td>${f === 'Plant' ? '<span class="sw-mut">locked</span>' : same ? '<span class="sw-mut">same</span>' : '<b>changed</b>'}</td></tr>`;
            })
            .join('')}</table>`
        : `<table class="sw-t"><tr><th>Field</th><th>Entered by the BA</th></tr>${data.map(([f, o]) => `<tr><td>${esc(f)}</td><td>${esc(o ?? '-')}</td></tr>`).join('')}</table>`;
      const kv = (rows: [string, string | undefined][]) => `<table class="sw-t sw-kv">${rows.filter(([, v]) => v).map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v!)}</td></tr>`).join('')}</table>`;
      const statusOk = !r.expectedStatus || sowResult({ ...r, checks: [] }).ok;
      const action = kv([
        ['Action', r.action?.replace(/\s+-\s+".*$/, '') ?? 'None (Pending)'],
        ['Confirmation message', r.actionMessage ?? r.action?.match(/"(.*)"$/)?.[1]],
        ['Expected status', r.expectedStatus],
        ['Status shown', `${r.status ?? 'Pending'}${r.expectedStatus ? (statusOk ? '  (as expected)' : '  (NOT as expected)') : ''}`],
        ['Remarks', r.remarks ? shortText(r.remarks) : undefined],
      ]) + (r.notes?.length ? `<div class="sw-note"><b>Portal problems met</b><ul>${r.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul></div>` : '');
      const groups = sowGroups(list);
      const byStep = `<table class="sw-t sw-steps"><tr><th>Checked in</th><th>Passed</th><th>Failed</th></tr>${groups
        .map((g) => {
          const bad = g.items.filter((c) => !c.ok).length;
          return `<tr class="${bad ? 'sw-bad' : ''}"><td>${esc(g.name)}</td><td>${g.items.length - bad}</td><td>${bad}</td></tr>`;
        })
        .join('')}</table>`;
      const failedBox = failed.length
        ? `<div class="sw-failbox"><b>What failed</b><ul>${failed.map((c) => `<li><b>${esc(c.field)}</b> (${esc(c.at)}): expected <b>${esc(c.expected)}</b>, shown <b>${esc(c.shown)}</b></li>`).join('')}</ul></div>`
        : '';
      const allChecks = `<details class="sw-all"><summary>Show all ${list.length} checks of SOW ${esc(r.sowId)}</summary><table class="sw-t"><tr><th>Field</th><th>Expected</th><th>Shown</th><th>Result</th></tr>${groups
        .map(
          (g) =>
            `<tr class="sw-grp"><th colspan="4">${esc(g.name)}</th></tr>` +
            g.items.map((c) => `<tr class="${c.ok ? '' : 'sw-bad'}"><td>${esc(c.field)}</td><td>${esc(shortText(c.expected, 120))}</td><td>${esc(shortText(c.shown, 120))}</td><td>${c.ok ? '<span class="sw-p">Pass</span>' : '<b class="sw-f">Fail</b>'}</td></tr>`).join(''),
        )
        .join('')}</table></details>`;
      const passed = list.length - failed.length;
      return `<section id="sow-${esc(r.sowId)}" class="sw-sec ${res.ok ? 'ok' : 'ko'}">
        <div class="sw-head"><span class="sw-num">SOW ${i + 1}</span><b>SOW ID ${esc(r.sowId)}</b><span class="sw-scn">Planned: ${esc(r.scenario ?? 'Created')} &middot; Status shown: <b style="${r.expectedStatus && !sowResult({ ...r, checks: [] }).ok ? 'color:var(--fail)' : ''}">${esc(r.status ?? 'Pending')}</b></span>${pill(res.ok)}</div>
        <div class="sw-who">Created by <b>${esc(r.createdBy)}</b>${r.baName ? ` (${esc(r.baName)})` : ''}${r.baLogin ? ` &middot; login ${esc(r.baLogin)}` : ''}${r.savedMessage ? ` &middot; "${esc(r.savedMessage)}"` : ''}</div>
        <div class="sw-grid">
          <div><h5>1. Data${m ? ' - created, modified by the BA' + (updated ? ", updated by the Operations Manager" : '') : updated ? ' - old and new' : ''}</h5>${dataTable}<h5>2. Operations Manager action</h5>${action}</div>
          <div><h5>3. Result</h5><div class="sw-res"><div class="sw-res-d">${donut({ passed, failed: failed.length, pending: 0 }, 'checks')}</div>
            <div>${pill(res.ok)}<p>${esc(res.why)}</p><p class="sw-mut">${passed} passed &middot; ${failed.length} failed</p></div></div>${failedBox}${byStep}</div>
        </div>${allChecks}</section>`;
    })
    .join('');
  return `<h4>SOW results</h4>${summary}${sections}`;
}

/** Caption of each I2679 report kind (card header). */
const SOW_DASH_KIND: Record<string, string> = { dashboard: 'SOW Dashboard', filters: 'SOW List filters', upload: 'SOW bulk upload', export: 'SOW Reports export', access: 'SOW menu access', api: 'SOW getDetails API', negative: 'SOW negative cases' };

/** I2679 SOW test cases have no Indent / LR / Trip number. */
const isSow = (r: ReportRow) => !!(r.sowRecords || r.sowDash || r.logins || r.company === 'SOW' || /^I2679/i.test(r.scenarioId));

/** SOW tests: which logins were used (BA name and User ID). */
function loginsBlock(row: ReportRow): string {
  if (!row.logins?.length) return '';
  return `<h4>Logins used</h4><table class="it"><thead><tr><th>Login</th><th>BA name</th><th>User ID</th></tr></thead><tbody>${row.logins
    .map((l) => `<tr><td>${esc(l.who)}</td><td>${l.name ? esc(l.name) : '<em>-</em>'}</td><td><b>${esc(l.userId || '-')}</b></td></tr>`)
    .join('')}</tbody></table>`;
}

/** Where the test failed, the end-of-test screenshot, and one screenshot per failed check (with its failure text). */
function failBlock(row: ReportRow): string {
  const shots = row.failShots ?? [];
  if (row.outcome !== 'failed' && !shots.length) return '';
  const list = shots.length
    ? `<h4>Screenshots of the failed checks (${shots.length})</h4>${shots
        .map((x, i) => `<figure class="fshot"><figcaption><b>FAILED ${i + 1}</b> &middot; ${esc(x.role)} login<ul>${x.label
          .split(' || ')
          .map((m) => `<li>${esc(m)}</li>`)
          .join('')}</ul></figcaption><img class="shot" loading="lazy" alt="Screenshot of failed check ${i + 1}" src="${x.src}"></figure>`)
        .join('')}`
    : '';
  const end = row.outcome === 'failed'
    ? `<b>Failed at: ${esc(row.failedStep ?? 'test setup / teardown')}</b><pre>${esc(row.failure ?? 'No error message was recorded.')}</pre>${row.screenshot ? `<h4>Screenshot at the end of the test</h4><img class="shot" alt="Screenshot taken where the test failed" src="${row.screenshot}">` : ''}`
    : '';
  return `<div class="fail">${end}${list}</div>`;
}

function card(row: ReportRow, link?: string): string {
  const ids =
    row.outcome === 'pending'
      ? `<div class="pend">${esc(row.pendingReason)}</div>`
      : isSow(row)
      ? ''
      : `<div class="ids">${field('Indent ID', row.indentId)}${field('LR Number', row.lrNumber)}${field('Trip Number', row.tripNumber)}</div>`;
  const details =
    row.outcome === 'pending'
      ? ''
      : row.sowDash
      ? `${loginsBlock(row)}${sowDashBlock(row.sowDash)}${row.sowRecords ? sowBlock(row.sowRecords) : ''}
         <h4>Steps</h4>${timeline(row)}
         ${failBlock(row)}`
      : row.sowRecords
      ? `${loginsBlock(row)}${sowBlock(row.sowRecords)}
         <h4>Steps</h4>${timeline(row)}
         ${failBlock(row)}`
      : isSow(row)
      ? `${loginsBlock(row)}${row.sow ? `<h4>SOW</h4><div class="grid">${row.sow.map(([l, v]) => field(l, v)).join('')}</div>` : ''}
         <h4>Steps</h4>${timeline(row)}
         ${failBlock(row)}`
      : `<div class="grid">${field('Logged in as', row.role)}${field('Customer', row.customer)}${field('Consignor', row.consignor)}${field('Consignee', row.consignee)}${field('Service Type', row.service)}${field('Pickup Date & Time', row.pickup)}${field('Vehicle Type', row.vehicleType)}${field('Vehicle Count', row.vehicleCount)}${field('Reference Number', row.referenceNumber)}</div>
         ${row.assignment ? `<h4>Assign Driver &amp; BA</h4><div class="grid">${row.assignment.map(([l, v]) => field(l, v)).join('')}</div>` : ''}
         ${row.sowRecords ? sowBlock(row.sowRecords) : row.sow ? `<h4>SOW</h4><div class="grid">${row.sow.map(([l, v]) => field(l, v)).join('')}</div>` : ''}
         ${row.ulip ? (() => {
           const key = `assign-${row.company}-${row.role}-${row.tripNumber ?? row.indentId ?? row.scenarioId}`;
           return `<h4>ULIP Validation</h4><p>${ulipLink(key, row.ulip)}</p>${ulipModal(key, row.ulip)}`;
         })() : ''}
         ${combinationsBlock(row)}
         <h4>Steps</h4>${timeline(row)}
         ${failBlock(row)}`;
  return `<details class="card ${row.outcome}" ${row.outcome === 'pending' ? '' : 'open'}>
    <summary><span class="badge ${row.outcome}">${LABEL[row.outcome]}</span>
      <span class="who">${row.reportTitle ? `<b>${esc(row.reportTitle)}</b>` : `<b>${esc(row.company)}</b> &middot; ${esc(row.role)} login`}<small>${esc(row.scenarioId)}${row.reportTitle ? ` &middot; ${esc(row.role)}` : ''}</small></span>
      ${row.outcome === 'pending' ? '' : row.sowDash ? `<span class="quick"><b>${esc(row.sowDash.map((d) => SOW_DASH_KIND[d.kind] ?? d.kind).join(', '))}</b></span>` : row.sowRecords ? `<span class="quick">SOW <b>${esc(row.sowRecords.map((r) => r.sowId).join(', '))}</b></span>` : isSow(row) ? `<span class="quick"><b>SOW</b></span>` : `<span class="quick">Indent <b>${esc(row.indentId ?? '-')}</b> &middot; LR <b>${esc(row.lrNumber ?? '-')}</b> &middot; Trip <b>${esc(row.tripNumber ?? '-')}</b></span>`}
      <span class="dur">${secs(row.durationMs)}</span></summary>
    <div class="body">${ids}${details}${link ? `<p class="open"><a href="${esc(encodeURI(link))}">Open this test case report &rarr;</a></p>` : ''}</div></details>`;
}

const STYLE = `
.sw-sum{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px 14px;margin:6px 0 16px}.sw-sum-h{font-size:15px;margin-bottom:10px}.sw-p{color:var(--pass)}.sw-f{color:var(--fail)}.sw-mut{color:var(--mut)}
.sw-tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:10px}.sw-tile{display:flex;gap:12px;align-items:center;border:1px solid var(--line);border-top:4px solid var(--pass);border-radius:10px;padding:10px;color:inherit;text-decoration:none}.sw-tile.ko{border-top-color:var(--fail)}.sw-tile:hover{box-shadow:0 2px 8px rgba(0,0,0,.08)}
.sw-tile-d .donut,.sw-res-d .donut{width:84px;height:84px}.sw-tile-t{font-weight:700;font-size:15px}.sw-tile-s{color:var(--mut);margin:2px 0 6px}.sw-tile-w{font-size:12px;margin-top:6px;color:var(--mut)}
.sw-pill{display:inline-block;font-weight:700;font-size:12px;padding:2px 10px;border-radius:12px;color:#fff;background:var(--pass)}.sw-pill.ko{background:var(--fail)}
.sw-sec{background:var(--card);border:1px solid var(--line);border-left:6px solid var(--pass);border-radius:10px;padding:14px 16px;margin:14px 0}.sw-sec.ko{border-left-color:var(--fail)}
.sw-head{display:flex;gap:12px;align-items:center;flex-wrap:wrap;font-size:16px}.sw-num{background:var(--line);border-radius:6px;padding:1px 8px;font-size:13px;font-weight:700}.sw-scn{color:var(--mut)}.sw-head .sw-pill{margin-left:auto;font-size:13px}
.sw-who{color:var(--mut);font-size:12.5px;margin:4px 0 10px}.sw-grid{display:grid;grid-template-columns:minmax(0,1.5fr) minmax(0,1fr);gap:18px}@media (max-width:820px){.sw-grid{grid-template-columns:1fr}}
.sw-sec h5{margin:10px 0 6px;font-size:13px;text-transform:uppercase;letter-spacing:.04em;color:var(--mut)}
.sw-t{border-collapse:collapse;width:100%;font-size:12.5px}.sw-t th,.sw-t td{border-bottom:1px solid var(--line);padding:5px 8px;text-align:left;vertical-align:top;word-break:break-word}.sw-t tr:first-child th{background:color-mix(in srgb,var(--line) 50%,transparent)}.sw-kv th{width:38%;font-weight:600;background:none!important}
.sw-chg td{background:color-mix(in srgb,#f5b000 14%,transparent)}.sw-chg td:nth-child(3){font-weight:700}.sw-bad td{background:color-mix(in srgb,var(--fail) 10%,transparent)}.sw-grp th{background:color-mix(in srgb,var(--line) 80%,transparent);font-weight:600}
.sw-res{display:flex;gap:14px;align-items:center}.sw-res p{margin:6px 0 0}.sw-failbox{border:1px solid var(--fail);background:color-mix(in srgb,var(--fail) 8%,transparent);border-radius:8px;padding:8px 12px;margin:10px 0;font-size:12.5px}.sw-failbox ul{margin:4px 0 0;padding-left:18px}
.sw-steps th,.sw-steps td:not(:first-child){white-space:nowrap}.sw-t:not(.sw-kv) td:last-child{white-space:nowrap}.sw-note{border:1px solid var(--pend);background:color-mix(in srgb,var(--pend) 10%,transparent);border-radius:8px;padding:8px 12px;margin:10px 0;font-size:12.5px}.sw-note ul{margin:4px 0 0;padding-left:18px}.sw-all{margin-top:10px}.sw-all summary{cursor:pointer;font-weight:600;color:var(--brand)}
.sowscroll{overflow-x:auto}.sowt{border-collapse:collapse;width:100%;font-size:12.5px;margin:4px 0 10px}.sowt th,.sowt td{border:1px solid var(--line);padding:5px 8px;text-align:left;vertical-align:top;word-break:break-word}.sowt th{background:color-mix(in srgb,var(--line) 45%,transparent);font-weight:600}.sowt tr.ok td:last-child{color:var(--pass);font-weight:600}.sowt tr.ko td{background:color-mix(in srgb,var(--fail) 10%,transparent)}.sowt tr.ko td:last-child{color:var(--fail);font-weight:700}.sowres tr td:nth-child(8){font-weight:700}.sowres tr.ok td:nth-child(8){color:var(--pass)}.sowres tr.ko td:nth-child(8){color:var(--fail)}.sowres tr.ko td:last-child{color:inherit;font-weight:400}.sowchk{margin:6px 0}.sowover{display:flex;gap:28px;flex-wrap:wrap;margin:6px 0 10px}.sowd{text-align:center}.sowd .donut{width:130px;height:130px}.sowd p{margin:4px 0;font-size:12.5px;font-weight:600}.sowpanel{border:1px solid var(--line);border-left:5px solid var(--pass);border-radius:8px;padding:10px 14px;margin:12px 0}.sowpanel.ko{border-left-color:var(--fail)}.sowpanel header{display:flex;gap:14px;align-items:center;flex-wrap:wrap;margin-bottom:8px}.sowpanel header b{font-size:15px}.sowpanel header span{color:var(--muted,#666)}.badge{font-style:normal;font-weight:700;padding:2px 10px;border-radius:12px;color:#fff;margin-left:auto}.badge.ok{background:var(--pass)}.badge.ko{background:var(--fail)}.sowpbody{display:flex;gap:22px;align-items:flex-start;flex-wrap:wrap}.sowstats{flex:1;min-width:320px}.sowt td:last-child,.sowt th:last-child{white-space:nowrap}.sowt tr.grp th{background:color-mix(in srgb,var(--line) 80%,transparent)}.sowchk summary{cursor:pointer;font-weight:600}
:root{--bg:#f6f7f9;--card:#fff;--ink:#1c2430;--mut:#667085;--line:#e4e7ec;--pass:#1a9d5c;--fail:#d92d20;--pend:#b7791f;--brand:#c8102e}
@media (prefers-color-scheme:dark){:root{--bg:#12161c;--card:#1b212b;--ink:#e8ecf2;--mut:#98a2b3;--line:#2a323f;--pass:#32c27d;--fail:#f4655a;--pend:#e0a83c}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.45 system-ui,"Segoe UI",Roboto,sans-serif}
.wrap{max-width:1080px;margin:0 auto;padding:24px 16px 48px}
header{display:flex;justify-content:space-between;align-items:flex-end;flex-wrap:wrap;gap:8px;border-bottom:3px solid var(--brand);padding-bottom:12px;margin-bottom:20px}
h1{margin:0;font-size:22px}header p{margin:0;color:var(--mut)}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:12px;margin-bottom:16px}
.kpi{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px 14px}.kpi span{color:var(--mut);font-size:12px}.kpi b{display:block;font-size:26px}
.kpi.passed b{color:var(--pass)}.kpi.failed b{color:var(--fail)}.kpi.pending b{color:var(--pend)}
.charts{display:grid;grid-template-columns:200px 1fr;gap:16px;background:var(--card);border:1px solid var(--line);border-radius:10px;padding:16px;margin-bottom:20px;align-items:center}
@media (max-width:620px){.charts{grid-template-columns:1fr}}
.donut{width:170px;height:170px;transform:rotate(-90deg);margin:auto;display:block}.donut text{transform:rotate(90deg);transform-origin:70px 70px;fill:var(--ink)}
.track{fill:none;stroke:var(--line);stroke-width:16}.arc{fill:none;stroke-width:16}.arc.passed{stroke:var(--pass)}.arc.failed{stroke:var(--fail)}.arc.pending{stroke:var(--pend)}
.d-big{font-size:26px;font-weight:700}.d-small{font-size:11px;fill:var(--mut)!important}
.crow{display:grid;grid-template-columns:90px 1fr 110px;gap:10px;align-items:center;margin:8px 0}.cname{font-weight:600}.ccount{color:var(--mut);font-size:12px;text-align:right}
.cbar{display:flex;height:26px;border-radius:6px;overflow:hidden;background:var(--line)}.seg{display:flex;align-items:center;justify-content:center;color:#fff;font-weight:600;font-size:12px}
.seg.passed{background:var(--pass)}.seg.failed{background:var(--fail)}.seg.pending{background:var(--pend)}
.legend{display:flex;gap:14px;color:var(--mut);font-size:12px;margin-top:6px}.legend i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:5px}
h2{font-size:16px;margin:22px 0 10px}
.card{background:var(--card);border:1px solid var(--line);border-left:5px solid var(--line);border-radius:10px;margin-bottom:10px}
.card.passed{border-left-color:var(--pass)}.card.failed{border-left-color:var(--fail)}.card.pending{border-left-color:var(--pend)}
summary{display:flex;align-items:center;gap:12px;padding:12px 14px;cursor:pointer;list-style:none}summary::-webkit-details-marker{display:none}
.badge{font-size:12px;font-weight:700;padding:3px 10px;border-radius:99px;color:#fff;white-space:nowrap}.badge.passed{background:var(--pass)}.badge.failed{background:var(--fail)}.badge.pending{background:var(--pend)}
.who{flex:1}.quick{color:var(--mut);font-size:13px;white-space:nowrap}.quick b{color:var(--ink)}@media (max-width:720px){.quick{display:none}}.who small{display:block;color:var(--mut);font-size:12px}.dur{color:var(--mut);white-space:nowrap}
.body{padding:0 14px 14px;border-top:1px solid var(--line)}
.ids{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px;margin:12px 0}
.ids .f{background:var(--bg);border-radius:8px;padding:8px 12px}.ids .f b{font-size:18px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:8px 18px}
.f span{display:block;color:var(--mut);font-size:12px}.f b{font-weight:600;word-break:break-word}.f em{color:var(--mut);font-weight:400}
h4{margin:16px 0 6px;font-size:13px;color:var(--mut);text-transform:uppercase;letter-spacing:.04em}
.step{display:grid;grid-template-columns:minmax(150px,260px) 1fr 60px;gap:10px;align-items:center;margin:4px 0}.sname{font-size:13px}
.sbar{background:var(--line);height:10px;border-radius:5px;overflow:hidden}.sbar i{display:block;height:100%}.sbar i.passed{background:var(--pass)}.sbar i.failed{background:var(--fail)}
.stime{color:var(--mut);font-size:12px;text-align:right}
.fail{margin-top:14px;border:1px solid var(--fail);border-radius:8px;padding:10px 12px}.fail pre{margin:6px 0 0;white-space:pre-wrap;word-break:break-word;font:12px/1.5 ui-monospace,Consolas,monospace}
.pend{margin:12px 0 4px;color:var(--pend);font-weight:600}.muted{color:var(--mut)}
header{border-image:linear-gradient(90deg,#2563eb,#7c3aed,#db2777,#ea580c) 1}
.kpi{border-top:4px solid var(--line)}.kpi:nth-child(1){border-top-color:#2563eb}.kpi.passed{border-top-color:var(--pass)}.kpi.failed{border-top-color:var(--fail)}.kpi.pending{border-top-color:var(--pend)}
.tl{display:grid;grid-template-columns:170px 1fr;gap:14px;align-items:center}@media (max-width:620px){.tl{grid-template-columns:1fr}}
.tld .donut{width:150px;height:150px}.dot{display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:7px}
.sbar{height:12px}.step{grid-template-columns:minmax(170px,280px) 1fr 60px}
.dbar{display:grid;grid-template-columns:150px 1fr 60px;gap:10px;align-items:center;margin:6px 0}.dbar .t{height:14px;border-radius:7px;overflow:hidden;background:var(--line)}.dbar .t i{display:block;height:100%}
.open{margin:14px 0 0}.open a{color:#2563eb;font-weight:600;text-decoration:none}
.shot{display:block;max-width:100%;height:auto;border:1px solid var(--line);border-radius:8px}
.fshot{margin:12px 0 18px;padding:10px;border:1px solid #f1c4c4;border-radius:8px;background:#fff}.fshot figcaption{margin-bottom:8px;color:#8a1c1c}.fshot ul{margin:4px 0 0 18px;padding:0;color:#333}
footer{margin-top:28px;color:var(--mut);font-size:12px}
details.sx>summary,details.ss>summary{display:block;padding:0;cursor:pointer}details.sx>summary .sname{text-decoration:underline dotted}
.sxb{margin:2px 0 10px 18px;padding:6px 10px;border-left:2px solid var(--line)}
ol.sub{margin:4px 0;padding-left:22px}ol.sub li{margin:3px 0}.acts{margin:4px 0 4px 6px;font-size:12px;color:var(--mut)}.acts ol{margin:2px 0;padding-left:22px;font-family:ui-monospace,Consolas,monospace}
.acts li.bad{color:var(--fail)}
${COMBO_STYLE}
${SOW_DASH_STYLE}
.it{width:100%;border-collapse:collapse}.it th,.it td{text-align:left;padding:8px 10px;border-bottom:1px solid var(--line)}.it th{color:var(--mut);font-size:12px;text-transform:uppercase}.it em{color:var(--mut)}
`;

/** One line per indent: which login created it and the LR / Trip number captured for that Indent ID. */
function indentTable(rows: ReportRow[]): string {
  const withIndent = rows.filter((r) => r.outcome !== 'pending' && !isSow(r));
  if (!withIndent.length) return '';
  const cell = (v?: string) => (v ? `<b>${esc(v)}</b>` : '<em>-</em>');
  const body = withIndent
    .map((r) => r.combinations?.results?.length
      ? [...r.combinations.results].sort((a, b) => a.combo.no - b.combo.no).map((c) => `<tr><td>${esc(r.company)}</td><td>${esc(r.role)} (${esc(c.combo.id)})</td><td>${cell(c.indentId)}</td><td>${cell(c.lrNumber)}</td><td>${c.tripNumber ? `<a href="#${esc(comboAnchor(c))}">${cell(c.tripNumber)}</a>` : cell()}</td><td><span class="badge ${c.status === 'PASS' ? 'passed' : 'failed'}">${c.status === 'PASS' ? 'Passed' : 'Failed'}</span></td></tr>`).join('')
      : `<tr><td>${esc(r.company)}</td><td>${esc(r.role)}</td><td>${cell(r.indentId)}</td><td>${cell(r.lrNumber)}</td><td>${cell(r.tripNumber)}</td><td><span class="badge ${r.outcome}">${LABEL[r.outcome]}</span></td></tr>`)
    .join('');
  return `<h2>Indent, LR and Trip numbers</h2><div class="charts" style="display:block;overflow-x:auto"><table class="it"><thead><tr><th>Company</th><th>Logged in as</th><th>Indent ID</th><th>LR Number</th><th>Trip Number</th><th>Result</th></tr></thead><tbody>${body}</tbody></table></div>
<style>.it{width:100%;border-collapse:collapse}.it th,.it td{text-align:left;padding:8px 10px;border-bottom:1px solid var(--line)}.it th{color:var(--mut);font-size:12px;text-transform:uppercase}.it em{color:var(--mut)}</style>`;
}

/** Run time of every executed test case, coloured by company. */
function durationChart(rows: ReportRow[]): string {
  const ran = rows.filter((r) => r.outcome !== 'pending');
  if (!ran.length) return '';
  const max = Math.max(...ran.map((r) => r.durationMs), 1);
  return `<h2>Run time per test case</h2><div class="charts" style="display:block">${ran
    .map((r) => `<div class="dbar"><span>${esc(r.company)} &middot; ${esc(r.role)}</span><span class="t"><i style="width:${Math.max(2, (r.durationMs / max) * 100)}%;background:${r.outcome === 'failed' ? '#d92d20' : (COMPANY_COLOR[r.company] ?? '#2563eb')}"></i></span><span class="stime">${secs(r.durationMs)}</span></div>`)
    .join('')}</div>`;
}

/** The report of ONE test case (one company, one login), written to its own timestamped file. */
export function renderTestReport(row: ReportRow, meta: { startedAt: Date; durationMs: number; browser?: string }): string {
  const when = meta.startedAt.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'medium' });
  const title = flowTitle(row);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} - ${esc(stamp(meta.startedAt))}</title><style>${STYLE}</style></head><body><div class="wrap">
<header><div><h1>${esc(title)}</h1><p>${esc(when)} &middot; ${esc(row.scenarioId)}${meta.browser ? ` &middot; ${esc(meta.browser)}` : ''}</p></div><span class="badge ${row.outcome}" style="font-size:15px">${LABEL[row.outcome]}</span></header>
${card(row)}
</div>${COMBO_SCRIPT}</body></html>`;
}

export function renderSummary(rows: ReportRow[], meta: { startedAt: Date; durationMs: number; browser?: string }, fileOf?: (row: ReportRow) => string): string {
  const counts: Record<Outcome, number> = { passed: 0, failed: 0, pending: 0 };
  rows.forEach((r) => counts[r.outcome]++);
  const order = { failed: 0, passed: 1, pending: 2 } as const;
  const companyOrder = ['Inbound', 'Outbound', 'MLL'];
  const sorted = [...rows].sort((a, b) => companyOrder.indexOf(a.company) - companyOrder.indexOf(b.company) || a.role.localeCompare(b.role) || order[a.outcome] - order[b.outcome]);
  const when = meta.startedAt.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Dealer Portal Automation Report</title><style>${STYLE}</style></head><body><div class="wrap">
<header><div><h1>Dealer Portal Automation Report</h1><p>${esc(when)} &middot; run time ${secs(meta.durationMs)}${meta.browser ? ` &middot; ${esc(meta.browser)}` : ''}</p></div></header>
<div class="kpis"><div class="kpi"><span>Test cases</span><b>${rows.length}</b></div><div class="kpi passed"><span>Passed</span><b>${counts.passed}</b></div><div class="kpi failed"><span>Failed</span><b>${counts.failed}</b></div><div class="kpi pending"><span>Pending data</span><b>${counts.pending}</b></div></div>
<div class="charts"><div>${donut(counts)}</div><div>${companyBars(rows)}<div class="legend"><span><i style="background:var(--pass)"></i>Passed</span><span><i style="background:var(--fail)"></i>Failed</span><span><i style="background:var(--pend)"></i>Pending data</span></div></div></div>
${durationChart(sorted)}${indentTable(sorted)}<h2>Test cases</h2>${sorted.map((r) => card(r, fileOf?.(r))).join('')}
<footer>Customer login and Operations Manager login are one test case each per company. Pending data = test data for that company has not been supplied yet, so the test was not run.</footer>
</div>${COMBO_SCRIPT}</body></html>`;
}
