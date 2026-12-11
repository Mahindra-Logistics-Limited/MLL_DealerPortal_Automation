import { expect, type Locator, type Page } from '@playwright/test';
import { sowConfig, type SowConfig, type SowFieldSpec } from '../config/sow.config';
import { sowDashConfig } from '../config/sowDashboard.config';
import { CreateIndentPage } from './CreateIndentPage';
import { button, chooseBySearch, chooseOption, dismissCookieBanner, fieldByCaption, formBlock, waitForLoadingToFinish, withElementRetry } from '../utilities/ui';

/** What a row of the SOW listing shows, keyed by column header. */
export type SowRow = Record<string, string>;

export interface SowFormData {
  values: Record<keyof SowConfig['fields'], string>;
  reportingDate: string;
  reportingIsoDate: string;
  reportingTime: string;
  reportingTime24: string;
}

/**
 * Start and end of a time slot in minutes, whatever the format: "07:00 to 07:30", "7:00 AM - 7:30 AM", "12 AM - 4 AM".
 * An end of midnight is 1440 (so "8 PM - 12 AM" equals "20:00 to 23:59" within a minute).
 */
export function slotMinutes(t: string): number[] {
  const out = [...t.replace(/\d{1,2}[-/.]\d{1,2}[-/.]\d{4}/g, ' ').matchAll(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/gi)].slice(0, 2).map((x) => {
    let h = Number(x[1]);
    if (x[3]) h = (h % 12) + (/pm/i.test(x[3]) ? 12 : 0);
    return h * 60 + Number(x[2] ?? 0);
  });
  if (out.length === 2 && out[1] <= out[0]) out[1] += 24 * 60;
  return out;
}

/** True when two slot texts have the same start and end (1 minute tolerance: 23:59 = midnight). */
export function sameSlot(a: string, b: string): boolean {
  const x = slotMinutes(a);
  const y = slotMinutes(b);
  return x.length === 2 && y.length === 2 && Math.abs(x[0] - y[0]) <= 1 && Math.abs(x[1] - y[1]) <= 1;
}

const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * I2679 - SOW Management page (listing, Create / Edit form, Approve, Reject, Delete) on the Dealer Portal.
 *
 * UNVERIFIED against the live portal: the SOW menu is hidden in QA. Every text comes from config/sow.config.ts, and each
 * control is found by role / label / caption with fallbacks for the portal's usual markup (ng-multiselect dropdowns,
 * calendar and clock widgets, icon buttons with a tooltip). Expect to adjust captions in the config on the first run.
 */
export class SowPage {
  constructor(
    readonly page: Page,
    private readonly cfg: SowConfig = sowConfig,
  ) {}

  // ---------- navigation / listing ----------

  /**
   * SOW listing (QA: /sow/list, where a BA lands after login). The side-menu links carry an icon glyph in their name
   * (" SOW List"), so the link is found by its address; the "SOW" group is expanded first when the link is hidden.
   */
  async open(): Promise<void> {
    const listPath = '/sow/list';
    await waitForLoadingToFinish(this.page);
    await dismissCookieBanner(this.page, false);
    const onList = new URL(this.page.url()).pathname.replace(/\/+$/, '').toLowerCase() === listPath;
    if (!(onList && (await this.table().isVisible().catch(() => false)))) {
      const link = this.page.locator(`a[href$="${listPath}"]`).first();
      if (!(await link.isVisible().catch(() => false))) {
        // Collapsed "SOW" group (e.g. Operations lands on /Indent): click its caption to expand it.
        const group = this.page.getByText(new RegExp(`^\\W*${esc(this.cfg.menuPath[0])}\\W*$`)).filter({ visible: true }).first();
        await group.click({ timeout: 5_000 }).catch(() => undefined);
        await link.waitFor({ state: 'visible', timeout: 5_000 }).catch(() => undefined);
      }
      // A link the sidebar covers (seen for Operations: "sidebar-menu intercepts pointer events") or a menu still collapsed:
      // open the listing by its address (the same route as the menu link).
      let clicked = (await link.isVisible().catch(() => false)) && (await link.click({ timeout: 5_000 }).then(() => true, () => false));
      // The menu link exists but the sidebar covers it: click it through the DOM (still the menu, not the address).
      if (!clicked && (await link.count())) clicked = await link.dispatchEvent('click', undefined, { timeout: 3_000 }).then(() => true, () => false);
      if (clicked) await this.page.waitForURL(new RegExp(`${listPath}/?$`), { timeout: 15_000 }).catch(() => (clicked = false));
      if (!clicked) {
        console.warn('[sow] menu SOW > SOW List could not be clicked; opening the SOW List by its address');
        await this.page.goto(new URL(listPath, this.page.url()).href);
      }
      await waitForLoadingToFinish(this.page);
    }
    await expect(this.table(), 'the SOW listing should be displayed').toBeVisible({ timeout: 60_000 });
  }

  table(): Locator {
    // The listing's table (its header has "SOW ID"), not the date-range picker's calendar tables on the same page.
    return this.page
      .locator('table, mat-table, [role="grid"]')
      .filter({ has: this.page.locator('th, mat-header-cell, [role="columnheader"]').filter({ hasText: new RegExp(`^\\s*${esc(this.cfg.ui.columns.sowId)}\\s*$`, 'i') }) })
      .first();
  }

  /** Clicks the status filter (a tab, a toggle button, or a "Status" dropdown) for Pending / Approved / Rejected / Expired. */
  async filterStatus(status: string): Promise<void> {
    await withElementRetry(this.page, `status filter "${status}"`, status, async () => {
      const tab = this.page
        .getByRole('tab', { name: new RegExp(`^\\s*${esc(status)}\\b`, 'i') })
        .or(this.page.getByRole('button', { name: new RegExp(`^\\s*${esc(status)}\\b`, 'i') }))
        .or(this.page.locator('.nav-link, .tab, .status-card, .card').filter({ hasText: new RegExp(`^\\s*${esc(status)}\\b`, 'i') }))
        .first();
      if (await tab.isVisible().catch(() => false)) await tab.click();
      else if (await this.page.locator(`ng-multiselect-dropdown[name="${sowDashConfig.listFilters.status}"], [name="${sowDashConfig.listFilters.status}"]`).first().isVisible().catch(() => false)) {
        // QA 2026-12-10: the filter bar is multi-select dropdowns + a mandatory Apply (no "Status" caption, no tabs).
        // Imported here: SowListReaderPage itself uses SowPage.
        const { SowListReaderPage } = await import('./SowListReaderPage');
        const reader = new SowListReaderPage(this.page, sowDashConfig);
        await reader.resetFilters();
        await reader.choose(sowDashConfig.listFilters.status, status);
        await reader.applyFilters();
      } else await chooseOption(this.page, this.page, this.cfg.ui.statusFilter, status);
      await waitForLoadingToFinish(this.page);
    });
  }

  /** Header captions of the listing, in order. */
  async headers(): Promise<string[]> {
    const cells = this.table().locator('thead th, [role="columnheader"], mat-header-cell');
    return (await cells.allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim());
  }

  /** Narrows the listing with its search box (when it has one) and returns the row holding the SOW ID. */
  async rowFor(sowId: string, timeoutMs = 30_000): Promise<Locator> {
    // The QA listing only has "Search By Trailer Number", which cannot find an SOW ID: use a search box only when it is generic.
    const search = this.page.getByPlaceholder(/search/i).filter({ visible: true }).first();
    const generic = !/trailer|vehicle|driver/i.test((await search.getAttribute('placeholder', { timeout: 2_000 }).catch(() => '')) ?? '');
    if (generic && (await search.isVisible().catch(() => false))) {
      await search.fill(sowId);
      await search.press('Enter').catch(() => undefined);
      await waitForLoadingToFinish(this.page);
    }
    // Match the SOW ID cell (first column) exactly: a bare number such as 12 would also match dates and trailer numbers.
    const idCell = this.page.locator('td:first-child, mat-cell:first-child').filter({ hasText: new RegExp(`^\\s*${esc(sowId)}\\s*$`) });
    const row = this.table().locator('tbody tr, mat-row').filter({ has: idCell }).first();
    await expect(row, `SOW ${sowId} should be listed`).toBeVisible({ timeout: timeoutMs });
    return row;
  }

  async isListed(sowId: string): Promise<boolean> {
    return this.rowFor(sowId, 10_000).then(
      () => true,
      () => false,
    );
  }

  /** The row's cells keyed by column header. */
  async read(row: Locator): Promise<SowRow> {
    const headers = await this.headers();
    const cells = (await row.locator('td, [role="cell"], [role="gridcell"], mat-cell').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim());
    const out: SowRow = {};
    headers.forEach((h, i) => {
      if (h) out[h] = cells[i] ?? '';
    });
    return out;
  }

  /** Value of a column, the header matched case-insensitively ("SOW Status" also matches "Status"). */
  static cell(row: SowRow, caption: string): string | undefined {
    const key = Object.keys(row).find((k) => norm(k) === norm(caption)) ?? Object.keys(row).find((k) => norm(k).includes(norm(caption)) || norm(caption).includes(norm(k)));
    return key === undefined ? undefined : row[key];
  }

  /** Row action: a button / link, or an icon with that tooltip, title or aria-label. */
  action(row: Locator, name: string): Locator {
    const re = new RegExp(`^\\s*${esc(name)}\\s*$`, 'i');
    return row
      .getByRole('button', { name: re })
      .or(row.getByRole('link', { name: re }))
      .or(row.locator(`[title="${name}" i], [aria-label="${name}" i], [mattooltip="${name}" i], [ng-reflect-message="${name}" i]`))
      .first();
  }

  /** True when the action is shown AND usable (not disabled, not greyed out). */
  async actionEnabled(row: Locator, name: string): Promise<boolean> {
    const a = this.action(row, name);
    if (!(await a.isVisible().catch(() => false))) return false;
    return a.evaluate((el) => {
      const h = el as HTMLElement;
      const st = getComputedStyle(h);
      return !(h as HTMLButtonElement).disabled && h.getAttribute('aria-disabled') !== 'true' && !/\bdisabled\b/.test(h.className) && st.pointerEvents !== 'none';
    });
  }

  /** The filter controls the listing offers (by caption). */
  async hasFilter(caption: string): Promise<boolean> {
    const f = fieldByCaption(this.page, caption)
      .or(formBlock(this.page, caption))
      .or(this.page.locator('label, .filter-label, mat-label').filter({ hasText: new RegExp(`^\\s*${esc(caption)}\\s*\\*?\\s*$`, 'i') }))
      .first();
    return f.isVisible().catch(() => false);
  }

  createButton(): Locator {
    return this.page.getByRole('button', { name: new RegExp(`^\\s*\\+?\\s*${esc(this.cfg.ui.createButton)}\\s*$`, 'i') }).first();
  }

  // ---------- form ----------

  async setField(spec: SowFieldSpec, value: string): Promise<string> {
    if (spec.kind === 'text') {
      const f = fieldByCaption(this.page, spec.caption).or(formBlock(this.page, spec.caption).locator('input, textarea')).first();
      await expect(f, `field "${spec.caption}" should be visible`).toBeVisible();
      await f.fill(value);
      await f.blur();
      return value;
    }
    // The portal's searchable dropdown (ng-multiselect, as on Create Indent); a labelled select / autocomplete otherwise.
    // Searched by NAME only (user rule): "LUCKNOW (NORTH 1)" -> "LUCKNOW", "A002 (A002)" -> "A002"; pasted first, then
    // typed character by character when the list shows nothing.
    const name = value.replace(/\s*\([^)]*\)\s*$/, '').trim() || value;
    if (await formBlock(this.page, spec.caption).locator('.dropdown-btn').isVisible().catch(() => false)) return chooseBySearch(this.page, spec.caption, name);
    await chooseOption(this.page, this.page, spec.caption, value);
    return value;
  }

  /** Reporting Date / Time: typed when the input accepts typing, else the portal's calendar and clock widgets. */
  async setReporting(d: SowFormData): Promise<void> {
    const typed = async (caption: string, value: string): Promise<boolean> => {
      const input = formBlock(this.page, caption).locator('input').or(fieldByCaption(this.page, caption)).first();
      await expect(input, `field "${caption}" should be visible`).toBeVisible();
      const editable = await input.evaluate((el) => !(el as HTMLInputElement).readOnly && !(el as HTMLInputElement).disabled);
      if (!editable) return false;
      const type = await input.getAttribute('type');
      await input.fill(type === 'date' ? d.reportingIsoDate : type === 'time' ? d.reportingTime24 : value);
      await input.blur();
      return true;
    };
    const widgets = new CreateIndentPage(this.page);
    if (!(await typed(this.cfg.reportingDateCaption, d.reportingDate))) await this.pickCalendarDate(this.cfg.reportingDateCaption, d.reportingDate, d.reportingIsoDate);
    // QA: the time is a "Time Slot" dropdown, filled by the flow like the other dropdowns (fields.timeSlot).
    if (await formBlock(this.page, this.cfg.reportingTimeCaption).locator('.dropdown-btn').isVisible().catch(() => false)) return;
    if (!(await typed(this.cfg.reportingTimeCaption, d.reportingTime))) await widgets.pickTime(d.reportingTime24, d.reportingTime, this.cfg.reportingTimeCaption);
  }

  /**
   * Reporting Date calendar (ngx-daterangepicker): moves back or forward to the month, then clicks the day. A day the
   * calendar does not allow (e.g. a past date) fails with a clear message instead of picking another day.
   */
  async pickCalendarDate(caption: string, display: string, iso: string): Promise<void> {
    const input = formBlock(this.page, caption).locator('input').first();
    if ((await input.inputValue().catch(() => '')) === display) return;
    await input.click();
    const cal = this.page.locator('.md-drppicker:not(.hidden)').first();
    await expect(cal, `the ${caption} calendar should open`).toBeVisible();
    const [y, m, day] = iso.split('-').map(Number);
    const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
    for (let i = 0; i < 36; i++) {
      const head = (await cal.locator('th.month').first().innerText()).toLowerCase();
      const diff = (y - Number(/\d{4}/.exec(head)?.[0])) * 12 + (m - 1 - months.findIndex((x) => head.includes(x)));
      if (diff === 0) break;
      await cal.locator(diff < 0 ? 'th.prev' : 'th.next').first().click();
    }
    const dayCells = cal.locator('td').filter({ hasText: new RegExp(`^\s*${day}\s*$`) });
    // A day before the calendar's first allowed date is rendered "off disabled" (like the other month's days).
    const inMonth = async () => {
      for (const c of await dayCells.all()) {
        const k = (await c.getAttribute('class')) ?? '';
        if (!/off/.test(k) || /disabled/.test(k)) return { c, k };
      }
      return undefined;
    };
    const found = await inMonth();
    if (!found || /disabled/.test(found.k)) {
      const min = await cal.locator('td.available:not(.off)').first().innerText().catch(() => '?');
      throw new Error(`${caption} ${display} cannot be selected: the portal's calendar has this day disabled (first selectable day in that month: ${min}). Past dates are not allowed.`);
    }
    const cell = found.c;
    const cls = (await cell.getAttribute('class')) ?? '';
    if (/\bdisabled\b/.test(cls) || !/\bavailable\b/.test(cls)) {
      throw new Error(`${caption} ${display} cannot be selected: the portal's calendar has this day disabled (past dates are not allowed)`);
    }
    await cell.click();
    await expect(input, `${caption} should show ${display}`).toHaveValue(display);
  }

  /**
   * Time Slot: the record whose start and end times equal the wanted ones, whatever the format
   * ("07:00 to 07:30", "7:00 AM - 7:30 AM", "12 AM - 4 AM"); else the usual search by text.
   */
  async chooseTimeSlot(spec: SowFieldSpec, value: string): Promise<string> {
    const want = slotMinutes(value);
    const texts = (await formBlock(this.page, spec.caption).locator('.dropdown-list li.multiselect-item-checkbox').allTextContents()).map((t) => t.replace(/\s+/g, ' ').trim());
    const same = (t: string) => sameSlot(t, value);
    const hit = texts.find(same);
    if (!hit && want.length === 2 && texts.length && !texts.some((t) => t.toLowerCase() === value.toLowerCase())) {
      throw new Error(`${spec.caption} "${value}" is not offered for this plant. Slots listed: ${texts.join(' | ')}`);
    }
    return chooseBySearch(this.page, spec.caption, hit ?? value);
  }

  /** Validation messages the form shows (e.g. a required field left empty). */
  async formErrors(): Promise<string[]> {
    const errs = this.page.locator('mat-error, .invalid-feedback, .error-message, .text-danger, .field-error').filter({ visible: true });
    return (await errs.allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim()).filter(Boolean);
  }

  /**
   * Searches a dropdown with a term (pasted, then typed character by character when nothing is listed) and selects a
   * RANDOM record among the results, excluding `skip`. Returns the record's text, or '' when the search lists nothing.
   */
  async chooseRandomBySearch(caption: string, term: string, skip: Set<string> = new Set()): Promise<string> {
    const block = formBlock(this.page, caption);
    await expect(block, `form field "${caption}" should be visible`).toBeVisible();
    if (!(await block.locator('.dropdown-list:not([hidden])').isVisible().catch(() => false))) await block.locator('.dropdown-btn').click();
    const search = block.locator('.dropdown-list input[type="text"]').first();
    const records = block.locator('.dropdown-list li.multiselect-item-checkbox');
    const listed = async () => (await records.allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim()).filter((t) => t && !skip.has(t.toLowerCase()) && !skip.has(t.replace(/\s*\(.*\)\s*$/, '').toLowerCase()));
    let found: string[] = [];
    for (const how of ['paste', 'type'] as const) {
      await search.fill('');
      if (how === 'paste') await search.fill(term);
      else await search.pressSequentially(term, { delay: 80 });
      await waitForLoadingToFinish(this.page);
      await this.page.waitForTimeout(700);
      found = await listed();
      if (found.length) break;
    }
    if (!found.length) {
      await this.clearDropdownSearch(caption);
      return '';
    }
    const chosen = found[Math.floor(Math.random() * found.length)];
    await records.filter({ hasText: new RegExp(`^\\s*${esc(chosen)}\\s*$`) }).first().click();
    if (await block.locator('.dropdown-list:not([hidden])').isVisible().catch(() => false)) await block.locator('.dropdown-btn').click();
    await waitForLoadingToFinish(this.page);
    return chosen;
  }

  /**
   * Trailer Number search (QA 2026-12-07): only TYPING reaches the server (a pasted text only filters the trailers already
   * loaded), and only from 4 characters. The term is typed, the server's answer (getTrailers) awaited, and a random listed
   * trailer (not in `skip`) selected. A number the server does not know answers 400 "No trailers found"; the dropdown then
   * shows "No data available" and its search box is gone until the form is reloaded: `broken` tells the caller to reset.
   */
  async searchTrailer(caption: string, term: string, skip: Set<string> = new Set()): Promise<{ chosen: string; broken: boolean; message: string }> {
    const block = formBlock(this.page, caption);
    await expect(block, `form field "${caption}" should be visible`).toBeVisible();
    const open = block.locator('.dropdown-list:not([hidden])');
    if (!(await open.isVisible().catch(() => false))) await block.locator('.dropdown-btn').click();
    const search = block.locator('.dropdown-list input[type="text"]').first();
    if (!(await search.isVisible().catch(() => false))) return { chosen: '', broken: true, message: 'search box not shown ("No data available")' };
    await search.fill('');
    await waitForLoadingToFinish(this.page);
    const answer = this.page.waitForResponse((r) => /getTrailers/i.test(r.url()) && (r.request().postData() ?? '').toUpperCase().includes(term.toUpperCase()), { timeout: 15_000 }).catch(() => null);
    await search.pressSequentially(term, { delay: 60 });
    const resp = await answer;
    const body = resp ? ((await resp.json().catch(() => ({}))) as { message?: string }) : {};
    const message = resp ? `${resp.status()} ${body.message ?? ''}`.trim() : 'no answer from the server';
    await waitForLoadingToFinish(this.page);
    await this.page.waitForTimeout(500);
    if (!resp || resp.status() >= 400) {
      const broken = !(await search.isVisible().catch(() => false));
      if (!broken) await this.clearDropdownSearch(caption);
      return { chosen: '', broken, message };
    }
    const records = block.locator('.dropdown-list li.multiselect-item-checkbox');
    const found = (await records.allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim()).filter((t) => t && !skip.has(t.toLowerCase()));
    if (!found.length) {
      await this.clearDropdownSearch(caption);
      return { chosen: '', broken: false, message: `${message} (only trailers already used)` };
    }
    const exact = found.find((t) => t.toUpperCase() === term.toUpperCase());
    const chosen = exact ?? found[Math.floor(Math.random() * found.length)];
    await records.filter({ hasText: new RegExp(`^\\s*${esc(chosen)}\\s*$`) }).first().click();
    if (await open.isVisible().catch(() => false)) await block.locator('.dropdown-btn').click();
    await waitForLoadingToFinish(this.page);
    return { chosen, broken: false, message };
  }

  /**
   * Driver search by mobile number (QA 2026-12-07): typing calls getDrivers?driver=<number>, whose answer carries each
   * driver's Date of Birth. Drivers without one are skipped (the portal refuses to save them: HTTP 500 "driverDob").
   * The list entry is matched on its LAST 10 DIGITS, as it may read "name - 9876543210" or "name - 919876543210".
   */
  async searchDriver(caption: string, mobile: string, skip: Set<string> = new Set()): Promise<{ chosen: string; message: string }> {
    const ten = mobile.replace(/\D/g, '').slice(-10);
    const block = formBlock(this.page, caption);
    await expect(block, `form field "${caption}" should be visible`).toBeVisible();
    const open = block.locator('.dropdown-list:not([hidden])');
    if (!(await open.isVisible().catch(() => false))) await block.locator('.dropdown-btn').click();
    const search = block.locator('.dropdown-list input[type="text"]').first();
    if (!(await search.isVisible().catch(() => false))) {
      await block.locator('.dropdown-btn').click().catch(() => undefined);
      return { chosen: '', message: 'search box not shown' };
    }
    await search.fill('');
    await waitForLoadingToFinish(this.page);
    const answer = this.page.waitForResponse((r) => /getDrivers/i.test(r.url()) && r.url().includes(ten), { timeout: 15_000 }).catch(() => null);
    await search.pressSequentially(ten, { delay: 50 });
    const resp = await answer;
    type Driver = { driverName?: string; driverMobileNo?: string; dob?: string };
    const data = resp ? (((await resp.json().catch(() => ({}))) as { data?: Driver[] }).data ?? []) : [];
    await waitForLoadingToFinish(this.page);
    await this.page.waitForTimeout(500);
    const last10 = (t: string) => (t.match(/(\d[\d\s]*)\s*$/)?.[1] ?? '').replace(/\D/g, '').slice(-10);
    const withDob = data.filter((d) => last10(d.driverMobileNo ?? '') === ten && (d.dob ?? '').trim() && !skip.has(`${(d.driverName ?? '').trim()} - ${ten}`.toLowerCase()));
    const records = block.locator('.dropdown-list li.multiselect-item-checkbox');
    const texts = (await records.allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim());
    const close = async () => {
      await search.fill('').catch(() => undefined);
      if (await open.isVisible().catch(() => false)) await block.locator('.dropdown-btn').click().catch(() => undefined);
      await waitForLoadingToFinish(this.page);
    };
    if (!resp || !data.length) {
      await close();
      return { chosen: '', message: resp ? `${resp.status()} no driver with mobile ${ten}` : 'no answer from the server' };
    }
    if (!withDob.length) {
      await close();
      return { chosen: '', message: `driver ${data.map((d) => (d.driverName ?? '').trim()).join(', ')} (${ten}) has no Date of Birth` };
    }
    const want = withDob[Math.floor(Math.random() * withDob.length)];
    const name = (want.driverName ?? '').trim().toLowerCase();
    const idx = texts.findIndex((t) => last10(t) === ten && t.toLowerCase().startsWith(name));
    const at = idx >= 0 ? idx : texts.findIndex((t) => last10(t) === ten);
    if (at < 0) {
      await close();
      return { chosen: '', message: `driver ${want.driverName} (${ten}) returned by the server but not listed (${texts.slice(0, 5).join(' | ')})` };
    }
    await records.nth(at).click();
    if (await open.isVisible().catch(() => false)) await block.locator('.dropdown-btn').click();
    await waitForLoadingToFinish(this.page);
    return { chosen: texts[at], message: `${resp.status()} ${want.driverName?.trim()}, Date of Birth ${want.dob}` };
  }

  /** Empties a dropdown's search box (a failed search leaves its text there and the list then shows nothing) and closes it. */
  async clearDropdownSearch(caption: string): Promise<void> {
    const block = formBlock(this.page, caption);
    const search = block.locator('.dropdown-list input[type="text"]').first();
    if (await search.isVisible().catch(() => false)) {
      await search.fill('').catch(() => undefined);
      await search.press('Escape').catch(() => undefined);
    }
    if (await block.locator('.dropdown-list:not([hidden])').isVisible().catch(() => false)) await block.locator('.dropdown-btn').click().catch(() => undefined);
    await waitForLoadingToFinish(this.page);
  }

  /** Every record a dropdown offers (its texts, in order). */
  async slotOptions(caption: string): Promise<string[]> {
    const block = formBlock(this.page, caption);
    const items = block.locator('.dropdown-list li.multiselect-item-checkbox');
    // Seen on QA after the Create form is reloaded: the list is empty until the dropdown is opened (it then loads).
    if (!(await items.first().waitFor({ state: 'attached', timeout: 10_000 }).then(() => true, () => false))) {
      await waitForLoadingToFinish(this.page);
      await block.locator('.dropdown-btn').click().catch(() => undefined);
      await waitForLoadingToFinish(this.page);
      await expect(items.first(), `"${caption}" should offer records`).toBeAttached({ timeout: 20_000 });
      if (await block.locator('.dropdown-list:not([hidden])').isVisible().catch(() => false)) await block.locator('.dropdown-btn').click().catch(() => undefined);
    }
    return (await items.allTextContents()).map((t) => t.replace(/\s+/g, ' ').trim()).filter(Boolean);
  }

  /** Opens a searchable dropdown and picks its first record; returns the record's text. */
  async chooseFirst(caption: string): Promise<string> {
    const block = formBlock(this.page, caption);
    await block.locator('.dropdown-btn').click();
    const first = block.locator('.dropdown-list li.multiselect-item-checkbox').first();
    await expect(first, `"${caption}" should list at least one record`).toBeVisible({ timeout: 15_000 });
    const text = (await first.innerText()).replace(/\s+/g, ' ').trim();
    await first.click();
    if (await block.locator('.dropdown-list:not([hidden])').isVisible().catch(() => false)) await block.locator('.dropdown-btn').click();
    await waitForLoadingToFinish(this.page);
    return text;
  }

  /** Ticks the Tracking "SIM Tracking" box (used when no GPS Device is supplied). */
  async tickSimTracking(): Promise<void> {
    const box = this.page.getByRole('checkbox', { name: new RegExp(esc(this.cfg.simTrackingCheckbox), 'i') }).or(this.page.locator('#simTracking')).first();
    await expect(box, `"${this.cfg.simTrackingCheckbox}" should be on the form`).toBeVisible();
    if (!(await box.isChecked())) await box.check();
    await waitForLoadingToFinish(this.page);
  }

  /**
   * GPS Device and SIM Tracking as the form shows them (both are filled by the portal from the Trailer Number), and
   * whether the user could change them. Nothing is clicked or typed.
   */
  async trackingState(gpsCaption: string): Promise<{ gps: string; gpsShown: boolean; gpsEditable: boolean; sim: 'ticked' | 'not ticked' | 'not shown'; simEditable: boolean }> {
    await waitForLoadingToFinish(this.page);
    const block = formBlock(this.page, gpsCaption);
    const gpsShown = await block.isVisible().catch(() => false);
    let gps = '';
    let gpsEditable = false;
    if (gpsShown) {
      gps = (await this.fieldText(gpsCaption).catch(() => '')).replace(/\s+x\s*$/i, '').trim();
      if (/^(select|search.*|--.*)$/i.test(gps)) gps = '';
      gpsEditable = !(await this.fieldLocked(gpsCaption).catch(() => true));
    }
    const box = this.page.getByRole('checkbox', { name: new RegExp(esc(this.cfg.simTrackingCheckbox), 'i') }).or(this.page.locator('#simTracking')).first();
    const simShown = (await box.count().catch(() => 0)) > 0;
    let sim: 'ticked' | 'not ticked' | 'not shown' = 'not shown';
    let simEditable = false;
    if (simShown) {
      sim = (await box.isChecked().catch(() => false)) ? 'ticked' : 'not ticked';
      simEditable = await box
        .evaluate((el) => {
          const i = el as HTMLInputElement;
          const lockedEl = (n: Element | null) => !!n && (n.getAttribute('aria-disabled') === 'true' || /\bdisabled\b/.test((n as HTMLElement).className) || getComputedStyle(n).pointerEvents === 'none');
          return !(i.disabled || i.readOnly || lockedEl(i) || lockedEl(i.closest('label, .form-check, .checkbox, mat-checkbox')));
        })
        .catch(() => false);
    }
    return { gps, gpsShown, gpsEditable, sim, simEditable };
  }

  /** True when the form field cannot be changed (disabled / read-only input, or a disabled dropdown). */
  async fieldLocked(caption: string): Promise<boolean> {
    const block = formBlock(this.page, caption);
    const control = (await block.isVisible().catch(() => false)) ? block : fieldByCaption(this.page, caption);
    await expect(control, `field "${caption}" should be shown on the form`).toBeVisible();
    return control.evaluate((el) => {
      const nodes = [el, ...Array.from(el.querySelectorAll('input, select, textarea, button, .dropdown-btn, .multiselect-dropdown'))] as HTMLElement[];
      const interactive = nodes.filter((n) => /^(INPUT|SELECT|TEXTAREA|BUTTON)$/.test(n.tagName) || n.classList.contains('dropdown-btn'));
      const locked = (n: HTMLElement) =>
        (n as HTMLInputElement).disabled || (n as HTMLInputElement).readOnly || n.getAttribute('aria-disabled') === 'true' || /\bdisabled\b/.test(n.className) || getComputedStyle(n).pointerEvents === 'none';
      return locked(el as HTMLElement) || (interactive.length > 0 && interactive.every(locked));
    });
  }

  /** Text the form currently shows for a field (input value, or the dropdown's selected text). */
  async fieldText(caption: string): Promise<string> {
    const block = formBlock(this.page, caption);
    if (await block.isVisible().catch(() => false)) {
      const input = block.locator('input').first();
      const v = (await input.isVisible().catch(() => false)) ? await input.inputValue().catch(() => '') : '';
      return (v || (await block.locator('.dropdown-btn, .selected-item, select').first().innerText().catch(() => ''))).replace(/\s+/g, ' ').trim();
    }
    return (await fieldByCaption(this.page, caption).inputValue().catch(() => '')).trim();
  }

  async clickButton(name: string): Promise<void> {
    const b = button(this.page, name).or(this.page.getByRole('button', { name: new RegExp(`^\\s*${esc(name)}\\s*$`, 'i') })).first();
    await expect(b, `button "${name}" should be visible`).toBeVisible();
    await b.click();
  }

  /** Confirmation popup after Approve / Delete ("Are you sure?"): clicks Yes / Confirm / OK when one is shown. */
  async confirmIfAsked(): Promise<void> {
    for (const name of this.cfg.ui.confirmButtons) {
      const b = this.page.locator('mat-dialog-container, .modal.show, .swal2-popup, [role="dialog"], [role="alertdialog"]').getByRole('button', { name, exact: true }).first();
      if (await b.isVisible({ timeout: 2_000 }).catch(() => false)) {
        await b.click();
        break;
      }
    }
    // Saving can take long on QA (spinner seen for 30+ s): up to 2 minutes.
    await waitForLoadingToFinish(this.page, 120_000);
  }

  /** The toast / alert text shown after an action ('' when none was caught). */
  async notification(timeoutMs = 15_000): Promise<string> {
    const toast = this.page.locator('.toast-message, .toast, .swal2-html-container, .swal2-title, .snackbar, simple-snack-bar, [role="alert"], [role="status"]').filter({ hasText: /\S/ }).first();
    return toast.waitFor({ state: 'visible', timeout: timeoutMs }).then(
      async () => (await toast.innerText()).replace(/\s+/g, ' ').trim(),
      () => '',
    );
  }

  /** Closes the visible toasts and waits until they are gone (so the next message is not the old one). */
  async dismissNotifications(): Promise<void> {
    const toasts = this.page.locator('.toast-message, .toast, simple-snack-bar, [role="alert"]').filter({ visible: true });
    for (const close of await this.page.locator('.toast-close-button, .toast [aria-label="Close" i], snack-bar-container button').filter({ visible: true }).all()) await close.click().catch(() => undefined);
    await expect(toasts).toHaveCount(0, { timeout: 15_000 }).catch(() => undefined);
  }

  // ---------- reject popup ----------

  rejectDialog(): Locator {
    return this.page.locator('mat-dialog-container, .modal.show, .swal2-popup, [role="dialog"]').filter({ hasText: /reject|reason/i }).last();
  }

  async fillRejectReason(reason: string): Promise<void> {
    const dlg = this.rejectDialog();
    const box = dlg
      .getByLabel(new RegExp(esc(this.cfg.ui.rejectReasonCaption), 'i'))
      .or(dlg.getByPlaceholder(new RegExp(esc(this.cfg.ui.rejectReasonCaption), 'i')))
      .or(dlg.locator('textarea, input[type="text"]'))
      .first();
    await expect(box, 'the rejection reason box should be shown').toBeVisible();
    await box.fill(reason);
  }

  async submitReject(): Promise<void> {
    const dlg = this.rejectDialog();
    const b = dlg.getByRole('button', { name: new RegExp(`^\\s*(${esc(this.cfg.ui.rejectSubmitButton)}|${esc(this.cfg.ui.rejectAction)})\\s*$`, 'i') }).last();
    await expect(b, 'the Submit / Reject button of the popup should be visible').toBeVisible();
    await b.click();
  }
}
