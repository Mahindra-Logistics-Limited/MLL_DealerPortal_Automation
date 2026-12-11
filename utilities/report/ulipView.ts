import type { Locator } from '@playwright/test';

/**
 * The ULIP checks as the report shows them: a "View ULIP checks" link that opens a popup laid out like the portal's
 * ULIP Validation popup (headline, "N/M checks passed", one row per check with a green tick or a red cross and its text),
 * plus the screenshot of the real popup when the portal showed one.
 *
 * Plain HTML + CSS (:target), no script needed, so it works in the summary report, in a standalone attachment page and in Allure.
 */
export interface UlipView {
  /** "ULIP Validation Passed" / "ULIP Validation Failed" (as on screen, or derived from the server result). */
  headline: string;
  /** Where the checks come from, e.g. "Popup on screen" or "Server result (no popup is shown when every check passes)". */
  source: string;
  checks: { title: string; ok: boolean; text?: string }[];
  /** Screenshot of the popup itself (data URI), when the portal showed one. */
  image?: string;
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const safeId = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, '_');

export const ULIP_STYLE = `
.ulip-link{display:inline-block;padding:3px 10px;border-radius:6px;border:1px solid currentColor;font-weight:600;font-size:12px;text-decoration:none}
.ulip-link.ok{color:#1b7f3b}.ulip-link.bad{color:#c62828}
.ulip-modal{display:none;position:fixed;inset:0;z-index:1000;background:rgba(0,0,0,.55);align-items:flex-start;justify-content:center;overflow:auto;padding:40px 12px}
.ulip-modal:target{display:flex}
.ulip-box{background:#fff;color:#1c2430;width:min(560px,100%);border-radius:10px;box-shadow:0 12px 40px rgba(0,0,0,.35);font:14px/1.45 system-ui,"Segoe UI",Roboto,sans-serif}
.ulip-head{display:flex;align-items:center;gap:10px;padding:14px 18px;border-bottom:1px solid #e4e7ec}
.ulip-head .ic{width:30px;height:30px;border-radius:50%;display:flex;align-items:center;justify-content:center;color:#fff;font-weight:700;font-size:17px;flex:none}
.ulip-head .ic.ok{background:#1b7f3b}.ulip-head .ic.bad{background:#c62828}
.ulip-head b{font-size:16px;display:block}.ulip-head small{color:#667085}
.ulip-head .x{margin-left:auto;text-decoration:none;color:#667085;font-size:22px;line-height:1}
.ulip-list{list-style:none;margin:0;padding:8px 18px}
.ulip-list li{display:flex;gap:10px;align-items:flex-start;padding:7px 0;border-bottom:1px dashed #eceff3}
.ulip-list li:last-child{border-bottom:0}
.ulip-list .t{width:20px;height:20px;border-radius:50%;flex:none;display:flex;align-items:center;justify-content:center;color:#fff;font-size:12px;font-weight:700;margin-top:1px}
.ulip-list li.ok .t{background:#1b7f3b}.ulip-list li.bad .t{background:#c62828}
.ulip-list li.ok .n{color:#1b7f3b}.ulip-list li.bad .n{color:#c62828;font-weight:600}
.ulip-list .d{display:block;font-size:12px;color:#667085}
.ulip-foot{padding:10px 18px 16px;border-top:1px solid #e4e7ec}
.ulip-foot h6{margin:4px 0 8px;font-size:12px;color:#667085;text-transform:uppercase;letter-spacing:.04em}
.ulip-foot img{max-width:100%;border:1px solid #e4e7ec;border-radius:6px}
.ulip-foot .src{font-size:12px;color:#667085;margin:0 0 8px}
`;

const passedOf = (v: UlipView) => v.checks.filter((c) => c.ok).length;
const allOk = (v: UlipView) => v.checks.length > 0 && passedOf(v) === v.checks.length && !/fail/i.test(v.headline);

/** The link that opens the popup (e.g. "12/12 passed - View ULIP checks"). */
export function ulipLink(key: string, v: UlipView, label?: string): string {
  const ok = allOk(v);
  const text = label ?? `${v.checks.length ? `${passedOf(v)}/${v.checks.length} passed - ` : ''}View ULIP checks`;
  return `<a class="ulip-link ${ok ? 'ok' : 'bad'}" href="#ulip-${safeId(key)}">${esc(text)}</a>`;
}

/** The popup itself (hidden until its link is clicked). `back` is the anchor the Close button returns to. */
export function ulipModal(key: string, v: UlipView, back = ''): string {
  const ok = allOk(v);
  const rows = v.checks
    .map((c) => `<li class="${c.ok ? 'ok' : 'bad'}"><span class="t">${c.ok ? '&#10003;' : '&#10007;'}</span><span><span class="n">${esc(c.title)}</span>${c.text ? `<span class="d">${esc(c.text)}</span>` : ''}</span></li>`)
    .join('');
  return `<div class="ulip-modal" id="ulip-${safeId(key)}"><div class="ulip-box">
<div class="ulip-head"><span class="ic ${ok ? 'ok' : 'bad'}">${ok ? '&#10003;' : '!'}</span><span><b>${esc(v.headline)}</b><small>${passedOf(v)} of ${v.checks.length} check(s) passed</small></span><a class="x" href="#${esc(back)}" title="Close">&times;</a></div>
${rows ? `<ul class="ulip-list">${rows}</ul>` : '<p style="padding:8px 18px"><em>No ULIP check was listed.</em></p>'}
<div class="ulip-foot"><p class="src">Source: ${esc(v.source)}</p>${v.image ? `<h6>Popup as shown in the portal</h6><img alt="ULIP popup screenshot" src="${v.image}">` : ''}</div>
</div></div>`;
}

/** A standalone page with the popup open (attached to the test, so it can also be opened from the Playwright / Allure report). */
export function ulipPage(title: string, v: UlipView): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>body{margin:0;background:#f6f7f9}${ULIP_STYLE}.ulip-modal{display:flex;position:static;background:none}.ulip-head .x{display:none}</style></head>
<body>${ulipModal('page', v)}</body></html>`;
}

/** Screenshot of the popup element only, as a data URI (undefined when it cannot be taken). */
export async function popupImage(popup: Locator): Promise<string | undefined> {
  try {
    return `data:image/png;base64,${(await popup.screenshot({ timeout: 10_000 })).toString('base64')}`;
  } catch {
    return undefined;
  }
}
