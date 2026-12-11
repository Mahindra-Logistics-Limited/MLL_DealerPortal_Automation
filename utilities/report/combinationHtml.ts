import { GPS_LABEL, describeCombo, type ComboResult } from '../../pages/flows/IndentAssignmentCombinations';
import { ULIP_STYLE, ulipLink, ulipModal, type UlipView } from './ulipView';

/** What the run writes to the "combination-results" attachment and what the HTML report reads back. */
export interface CombinationRunData {
  company: string;
  role: string;
  /** Indent data common to every combination (label -> value). */
  common: [string, string][];
  /** The BA / Driver / GPS device / Vehicle used when the field is "Given". */
  values: { baName: string; driverName: string; gpsDevice: string; vehicle: string };
  results: ComboResult[];
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const dash = (v?: string) => (v ? esc(v) : '<em>-</em>');
const GREEN = '#1b7f3b';
const RED = '#c62828';

/** Anchor of a combination's detail table: the Trip number when one was created, else the Test ID. */
export const comboAnchor = (r: ComboResult) => (r.tripNumber ? `trip-${r.tripNumber}` : `combo-${r.combo.id}`);

/** Styles used by the combination tables (self-contained, so the fragment also works as an Allure attachment). */
export const COMBO_STYLE = `
.ct{width:100%;border-collapse:collapse;margin:6px 0 12px;font-size:13px}
.ct th,.ct td{text-align:left;padding:6px 9px;border:1px solid var(--line,#e4e7ec);vertical-align:top}
.ct th{background:#c8102e;color:#fff;font-weight:600;font-size:12px}
.ct td.k{width:230px;color:var(--mut,#667085);font-weight:600;background:rgba(127,127,127,.06)}
.ct em{color:var(--mut,#667085)}
.ok{color:${GREEN};font-weight:700}.bad{color:${RED};font-weight:700}
.pill{display:inline-block;padding:2px 9px;border-radius:99px;color:#fff;font-weight:700;font-size:12px}
.pill.ok{background:${GREEN};color:#fff}.pill.bad{background:${RED};color:#fff}
.cdet{border:1px solid var(--line,#e4e7ec);border-left:5px solid ${GREEN};border-radius:8px;margin:10px 0;padding:0 12px 6px}
.cdet.FAIL{border-left-color:${RED}}.cdet>summary{padding:10px 0;cursor:pointer;font-weight:600}
.cdet h5{margin:12px 0 4px;font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:var(--mut,#667085)}
${ULIP_STYLE}`;

/**
 * The ULIP checks of one combination in the portal's popup layout. Taken from the popup when the portal showed one;
 * otherwise from the server result (the OM login shows no popup when every check passes). Undefined when no ULIP check ran.
 */
function ulipViewOf(r: ComboResult): UlipView | undefined {
  const u = r.ulip;
  if (!u.serverChecks.length && !u.popupShown) return undefined;
  const checks = u.serverChecks.length
    ? u.serverChecks.map((c) => {
        const line = u.lines.find((l) => l.text.toLowerCase().includes(c.title.toLowerCase()) && l.text.trim().toLowerCase() !== c.title.trim().toLowerCase());
        return { title: c.title, ok: c.isValid, text: [c.subTitle, line?.text].filter(Boolean).join(' | ') || undefined };
      })
    : u.lines.filter((l) => l.colour !== 'Other').map((l) => ({ title: l.text, ok: l.colour === 'Green' }));
  const allValid = checks.every((c) => c.ok);
  return {
    headline: u.popupShown && u.headline ? u.headline : allValid ? 'ULIP Validation Passed' : 'ULIP Validation Failed',
    source: u.popupShown ? 'ULIP popup shown in the portal (with the server result per check)' : 'Server result (createTrip) - the portal showed no popup because no check failed',
    checks,
    image: u.image,
  };
}

/** Key of a combination's ULIP popup in the page (unique: Trip number, or Test ID). */
const ulipKey = (r: ComboResult) => comboAnchor(r);

const pill = (pass: boolean, text: string) => `<span class="pill ${pass ? 'ok' : 'bad'}">${esc(text)}</span>`;

/** ULIP table: every check with its result and its text (server detail / the line in the popup), green when valid, red when not. */
function ulipTable(r: ComboResult): string {
  const u = r.ulip;
  const failedPopup = u.popupShown && /fail/i.test(u.headline);
  const head = `<p>ULIP checks expected: <b>${u.expected ? 'Yes' : 'No'}</b> &middot; "ULIP Validation Failed" popup: ${
    failedPopup ? `<span class="bad">TRIGGERED</span> (${esc(u.headline)})` : u.popupShown ? `shown: ${esc(u.headline)}` : `<span class="${u.serverChecks.some((c) => !c.isValid) ? 'bad' : 'ok'}">Not triggered</span>`
  }</p>`;
  if (!u.serverChecks.length && !u.lines.length) return `${head}<p><em>${u.expected ? 'The server ULIP result was not seen.' : 'No ULIP check is run (Driver / Vehicle not given).'}</em></p>`;
  const rows = u.serverChecks
    .map((c, i) => {
      const line = u.lines.find((l) => l.text.toLowerCase().includes(c.title.toLowerCase()));
      const text = [c.subTitle, line && line.text.trim().toLowerCase() !== c.title.trim().toLowerCase() ? line.text : ''].filter(Boolean).join(' | ');
      const cls = c.isValid ? 'ok' : 'bad';
      return `<tr><td>${i + 1}</td><td class="${cls}">${esc(c.title)}</td><td>${pill(c.isValid, c.isValid ? 'Valid' : 'NOT valid')}</td><td class="${cls}">${dash(text || (c.isValid ? 'Valid' : 'Failed'))}</td><td>${line ? `<span class="${line.colour === 'Red' ? 'bad' : line.colour === 'Green' ? 'ok' : ''}">${esc(line.colour)}</span>` : '<em>-</em>'}</td></tr>`;
    })
    .join('');
  const valid = u.serverChecks.filter((c) => c.isValid).length;
  const checks = u.serverChecks.length
    ? `<table class="ct"><thead><tr><th>#</th><th>ULIP check</th><th>Result</th><th>Text (server detail / popup)</th><th>Colour in popup</th></tr></thead><tbody>${rows}</tbody></table>
       <p>Server: <b class="${valid === u.serverChecks.length ? 'ok' : 'bad'}">${valid}/${u.serverChecks.length} valid</b></p>`
    : '';
  const popup = u.lines.length
    ? `<h5>Text in the ULIP popup (as on screen)</h5><table class="ct"><thead><tr><th>#</th><th>Text</th><th>Colour</th></tr></thead><tbody>${u.lines
        .map((l, i) => {
          const cls = l.colour === 'Red' ? 'bad' : l.colour === 'Green' ? 'ok' : '';
          return `<tr><td>${i + 1}</td><td class="${cls}">${esc(l.text)}</td><td class="${cls}">${esc(l.colour)}</td></tr>`;
        })
        .join('')}</tbody></table>`
    : '';
  return head + checks + popup;
}

/** The detail tables of one combination (test data, outcome, View LR Details icon, ULIP). */
export function comboDetail(r: ComboResult, d: Pick<CombinationRunData, 'common' | 'values'>, open = false): string {
  const c = r.combo;
  const v = d.values;
  const pass = r.status === 'PASS';
  const kv = (rows: [string, string | undefined, string?][]) =>
    `<table class="ct"><tbody>${rows.map(([k, val, cls]) => `<tr><td class="k">${esc(k)}</td><td${cls ? ` class="${cls}"` : ''}>${dash(val)}</td></tr>`).join('')}</tbody></table>`;
  const given = (on: boolean, value: string) => (on ? value : 'Not given');
  const gps = c.gps === 'gps' ? `GPS Device: ${v.gpsDevice}` : GPS_LABEL[c.gps];
  return `<details class="cdet ${r.status}" id="${esc(comboAnchor(r))}"${open ? ' open' : ''}>
<summary>${pill(pass, r.status)} ${esc(c.id)} - ${esc(describeCombo(c))} &middot; Indent ${dash(r.indentId)} &middot; LR ${dash(r.lrNumber)} &middot; Trip ${dash(r.tripNumber)}</summary>
<h5>Result</h5>${kv([
    ['Status', r.status, pass ? 'ok' : 'bad'],
    ['Indent ID', r.indentId],
    ['LR Number', r.lrNumber],
    ['Trip Number', r.tripNumber],
    ['Expected', r.expected],
    ['Actual', r.actual, pass ? 'ok' : 'bad'],
    ['Issues found', r.issues.join(' | ') || undefined, r.issues.length ? 'bad' : undefined],
    ['Message shown at Next', r.validationMessage],
    ['Duration', `${r.durationSec} s`],
    ['Started at (IST)', new Date(r.startedAt).toLocaleString('en-GB', { timeZone: 'Asia/Kolkata' })],
  ])}
<h5>Test data</h5>${kv([
    ...d.common.map(([k, val]) => [k, val] as [string, string]),
    ['BA', given(c.ba, v.baName)],
    ['Driver', given(c.driver, v.driverName)],
    ['GPS', gps],
    ['Vehicle', c.vehicleField === 'none' ? 'No Vehicle field for this service' : given(c.vehicle, v.vehicle)],
  ])}
<h5>Selected on the Create Indent form (read back from the screen)</h5>${kv([
    ['BA', r.selected.ba],
    ['Driver', r.selected.driver],
    ['GPS', r.selected.gps],
    ['Vehicle', r.selected.vehicle],
  ])}
<h5>View LR Details - view icon</h5>${kv([
    ['Icon expected / actual', `${r.iconExpected} / ${r.iconActual || '-'}`, r.iconActual && !r.iconExpected.startsWith('n/a') ? (r.iconExpected === r.iconActual ? 'ok' : 'bad') : undefined],
    ['Icon shows: BA', r.iconDetails.ba],
    ['Icon shows: Vehicle No', r.iconDetails.vehicle],
    ['Icon shows: Driver', r.iconDetails.driver],
    ['Icon shows: GPS Device', r.iconDetails.gps],
    ['Actions on the LR row', r.rowActions],
  ])}
<h5>ULIP Validation after Submit</h5>${(() => {
    const view = ulipViewOf(r);
    return view ? `<p>${ulipLink(ulipKey(r), view)}</p>${ulipModal(ulipKey(r), view, comboAnchor(r))}` : '';
  })()}${ulipTable(r)}
</details>`;
}

/** Overview table: one row per combination; the Trip number (or Test ID) links to its detail table. */
export function comboOverview(data: CombinationRunData, href: (anchor: string) => string = (a) => `#${a}`): string {
  const rows = [...data.results]
    .sort((a, b) => a.combo.no - b.combo.no)
    .map((r) => {
      const a = esc(href(comboAnchor(r)));
      const u = r.ulip;
      const valid = u.serverChecks.filter((x) => x.isValid).length;
      const view = ulipViewOf(r);
      const ulip = view ? ulipLink(ulipKey(r), view, u.serverChecks.length ? `${valid}/${u.serverChecks.length} valid - View` : 'View') : '<em>not run</em>';
      const popup = u.popupShown && /fail/i.test(u.headline) ? '<span class="bad">TRIGGERED</span>' : r.indentId && u.expected ? '<span class="ok">Not triggered</span>' : '<em>-</em>';
      return `<tr><td><a href="${a}">${esc(r.combo.id)}</a></td><td>${esc(describeCombo(r.combo))}</td><td>${pill(r.status === 'PASS', r.status)}</td><td>${dash(r.indentId)}</td><td>${dash(r.lrNumber)}</td><td>${r.tripNumber ? `<a href="${a}"><b>${esc(r.tripNumber)}</b></a>` : '<em>-</em>'}</td><td>${ulip}</td><td>${popup}</td><td class="${r.status === 'PASS' ? '' : 'bad'}">${esc(r.status === 'PASS' ? r.actual : r.issues.join(' | ') || r.actual)}</td></tr>`;
    })
    .join('');
  return `<table class="ct"><thead><tr><th>Test ID</th><th>Combination</th><th>Status</th><th>Indent ID</th><th>LR Number</th><th>Trip Number (open details)</th><th>ULIP checks</th><th>ULIP Failed popup</th><th>Result</th></tr></thead><tbody>${rows}</tbody></table>`;
}

/** Opens the <details> an anchor points to (Trip link clicked, or the page opened with #trip-...). */
export const COMBO_SCRIPT = `<script>(function(){function o(){var h=decodeURIComponent(location.hash.slice(1));if(!h)return;var e=document.getElementById(h);if(e){for(var p=e;p;p=p.parentElement){if(p.tagName==='DETAILS')p.open=true;}e.scrollIntoView();}}window.addEventListener('hashchange',o);document.addEventListener('DOMContentLoaded',o);})();</script>`;

/** A standalone page with one combination's tables (attached to the test, e.g. "CMB-08 - Trip M6704167"). */
export function comboPage(r: ComboResult, d: CombinationRunData): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(r.combo.id)} ${r.tripNumber ? `- Trip ${esc(r.tripNumber)}` : ''}</title>
<style>body{font:14px/1.45 system-ui,"Segoe UI",Roboto,sans-serif;margin:16px;color:#1c2430}${COMBO_STYLE}</style></head><body>
<h3>${esc(d.company)} &middot; ${esc(d.role)} login &middot; Create Indent with BA / Driver / GPS / Vehicle</h3>${comboDetail(r, d, true)}</body></html>`;
}
