/**
 * I2679 - report block for the SOW Dashboard (TC18/TC19) and SOW List filter (TC20/TC21) tests.
 * The tests attach one JSON ("SOW Dashboard report" / "SOW List Filters report") of this shape; summary.ts renders it.
 */

/** One checked line of a table: its cells and whether it matched. */
export interface DashRow {
  cells: string[];
  ok: boolean;
  /** Why it failed (shown in the "What failed" box). */
  why?: string;
}

export interface DashTable {
  title: string;
  /** How the expected values were worked out (shown under the title). */
  formula?: string;
  columns: string[];
  rows: DashRow[];
  /** Plain information lines, not checks. */
  notes?: string[];
  /** Information only (test data, overview): no Result column and its rows are not counted as checks. */
  info?: boolean;
}

export interface DashSection {
  /** "Operations Manager (Outbound) - December 2026 (current month)". */
  title: string;
  login: string;
  period: string;
  month: string;
  tables: DashTable[];
}

export interface DashReport {
  kind: 'dashboard' | 'filters' | 'upload' | 'export' | 'access' | 'api' | 'negative';
  title: string;
  /** Rules / formulas used, shown once at the top. */
  rules: string[];
  sections: DashSection[];
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function counts(sec: DashSection): { pass: number; fail: number } {
  let pass = 0;
  let fail = 0;
  for (const t of sec.tables) if (!t.info) for (const r of t.rows) r.ok ? pass++ : fail++;
  return { pass, fail };
}

function ring(pass: number, fail: number, size = 84): string {
  const total = pass + fail || 1;
  const r = 30;
  const c = 2 * Math.PI * r;
  const p = (pass / total) * c;
  const pct = Math.round((pass / total) * 100);
  return `<svg class="sd-ring" width="${size}" height="${size}" viewBox="0 0 80 80" role="img" aria-label="${pass} of ${pass + fail} checks passed">
    <circle cx="40" cy="40" r="${r}" fill="none" stroke="var(--line)" stroke-width="10"/>
    <circle cx="40" cy="40" r="${r}" fill="none" stroke="var(--pass)" stroke-width="10" stroke-dasharray="${p.toFixed(2)} ${c.toFixed(2)}" transform="rotate(-90 40 40)"/>
    ${fail ? `<circle cx="40" cy="40" r="${r}" fill="none" stroke="var(--fail)" stroke-width="10" stroke-dasharray="${(c - p).toFixed(2)} ${c.toFixed(2)}" stroke-dashoffset="${(-p).toFixed(2)}" transform="rotate(-90 40 40)"/>` : ''}
    <text x="40" y="44" text-anchor="middle" font-size="15" font-weight="700" fill="var(--ink)">${pct}%</text></svg>`;
}

function table(t: DashTable): string {
  const head = `<tr>${t.columns.map((c) => `<th>${esc(c)}</th>`).join('')}${t.info ? '' : '<th>Result</th>'}</tr>`;
  const body = t.rows
    .map((r) => t.info
      ? `<tr>${r.cells.map((c) => `<td>${c === 'PASS' ? '<b class="sd-p">PASS</b>' : c === 'FAILED' ? '<b class="sd-f">FAILED</b>' : esc(c)}</td>`).join('')}</tr>`
      : `<tr class="${r.ok ? 'ok' : 'ko'}">${r.cells.map((c) => `<td>${esc(c)}</td>`).join('')}<td>${r.ok ? 'PASS' : 'FAILED'}</td></tr>`)
    .join('');
  return `<h5>${esc(t.title)}</h5>${t.formula ? `<p class="sd-formula">${esc(t.formula)}</p>` : ''}${t.notes?.length ? `<ul class="sd-notes">${t.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}${t.rows.length ? `<div class="sd-scroll"><table class="sd-t"><thead>${head}</thead><tbody>${body}</tbody></table></div>` : ''}`;
}

/** The whole block: rules, one tile per login + month (ring of checks), then one section per login + month. */
export function sowDashBlock(reports: DashReport[]): string {
  return reports
    .map((rep, ri) => {
      const secs = rep.sections.map((s, i) => ({ s, i, ...counts(s) }));
      const pass = secs.reduce((a, x) => a + x.pass, 0);
      const fail = secs.reduce((a, x) => a + x.fail, 0);
      const tiles = secs
        .map(({ s, i, pass: p, fail: f }) => `<a class="sd-tile ${f ? 'ko' : 'ok'}" href="#sd-${ri}-${i}">${ring(p, f, 70)}<div><div class="sd-tile-t">${esc(s.login)}</div><div class="sd-tile-s">${esc(s.month)} &middot; ${esc(s.period)}</div><span class="sd-pill ${f ? 'ko' : ''}">${f ? 'FAILED' : 'PASS'}</span> <span class="sd-mut">${p} of ${p + f} checks passed</span></div></a>`)
        .join('');
      const sections = secs
        .map(({ s, i, pass: p, fail: f }) => {
          const failed = s.tables.filter((t) => !t.info).flatMap((t) => t.rows.filter((r) => !r.ok).map((r) => `${t.title}: ${r.why ?? r.cells.join(' | ')}`));
          return `<section id="sd-${ri}-${i}" class="sd-sec ${f ? 'ko' : 'ok'}">
            <div class="sd-head">${ring(p, f, 64)}<div><b>${esc(s.login)}</b><div class="sd-mut">${esc(s.month)} &middot; ${esc(s.period)}</div></div><span class="sd-pill ${f ? 'ko' : ''}">${f ? 'FAILED' : 'PASS'}</span></div>
            ${failed.length ? `<div class="sd-failbox"><b>What failed (${failed.length})</b><ul>${failed.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
            ${s.tables.map(table).join('')}
          </section>`;
        })
        .join('');
      return `<h4>${esc(rep.title)}</h4>
        <div class="sd-sum"><div class="sd-sum-h"><b>${secs.length} login/month check(s)</b>: <span class="sd-p">${secs.filter((x) => !x.fail).length} PASS</span> &middot; <span class="sd-f">${secs.filter((x) => x.fail).length} FAILED</span> <span class="sd-mut">| ${pass} of ${pass + fail} checks passed</span></div>
        <div class="sd-tiles">${tiles}</div>
        <details class="sd-rules"><summary>How the expected values are worked out</summary><ul>${rep.rules.map((r) => `<li>${esc(r)}</li>`).join('')}</ul></details></div>
        ${sections}`;
    })
    .join('');
}

export const SOW_DASH_STYLE = `
.sd-sum{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px 14px;margin:6px 0 16px}.sd-sum-h{font-size:15px;margin-bottom:10px}.sd-p{color:var(--pass);font-weight:700}.sd-f{color:var(--fail);font-weight:700}.sd-mut{color:var(--mut);font-size:12.5px}
.sd-tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:10px}.sd-tile{display:flex;gap:12px;align-items:center;border:1px solid var(--line);border-top:4px solid var(--pass);border-radius:10px;padding:10px;color:inherit;text-decoration:none}.sd-tile.ko{border-top-color:var(--fail)}.sd-tile-t{font-weight:700}.sd-tile-s{color:var(--mut);font-size:12.5px;margin:2px 0 4px}
.sd-pill{display:inline-block;font-weight:700;font-size:12px;padding:2px 10px;border-radius:12px;color:#fff;background:var(--pass)}.sd-pill.ko{background:var(--fail)}
.sd-rules{margin-top:10px}.sd-rules summary{cursor:pointer;font-weight:600;color:var(--brand);display:block;padding:0}.sd-rules ul{margin:6px 0 0;padding-left:20px;font-size:12.5px}
.sd-sec{background:var(--card);border:1px solid var(--line);border-left:6px solid var(--pass);border-radius:10px;padding:14px 16px;margin:14px 0}.sd-sec.ko{border-left-color:var(--fail)}
.sd-head{display:flex;gap:12px;align-items:center}.sd-head b{font-size:16px}.sd-head .sd-pill{margin-left:auto;font-size:13px}
.sd-sec h5{margin:14px 0 4px;font-size:13px;text-transform:uppercase;letter-spacing:.04em;color:var(--mut)}.sd-formula{margin:0 0 6px;font-size:12.5px;color:var(--mut);font-style:italic}.sd-notes{margin:0 0 6px;padding-left:20px;font-size:12.5px}
.sd-scroll{overflow-x:auto}.sd-t{border-collapse:collapse;width:100%;font-size:12.5px}.sd-t th,.sd-t td{border-bottom:1px solid var(--line);padding:5px 8px;text-align:left;vertical-align:top}.sd-t th{background:color-mix(in srgb,var(--line) 50%,transparent);white-space:nowrap}.sd-t td:last-child{font-weight:700;white-space:nowrap}.sd-t tr.ok td:last-child{color:var(--pass)}.sd-t tr.ko td{background:color-mix(in srgb,var(--fail) 9%,transparent)}.sd-t tr.ko td:last-child{color:var(--fail)}
.sd-failbox{border:1px solid var(--fail);background:color-mix(in srgb,var(--fail) 8%,transparent);border-radius:8px;padding:8px 12px;margin:10px 0;font-size:12.5px}.sd-failbox ul{margin:4px 0 0;padding-left:18px}
`;
