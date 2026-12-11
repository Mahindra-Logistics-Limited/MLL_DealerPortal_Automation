import { expect, type Locator, type Page } from '@playwright/test';
import { sowDashConfig, type DashBucket, type SowDashConfig } from '../config/sowDashboard.config';
import { SowPage } from './SowPage';
import { waitForLoadingToFinish } from '../utilities/ui';

/** One row of the SOW List as shown on the screen. */
export interface SowListRow {
  sowId: string;
  plant: string;
  lane1: string;
  zone1: string;
  lane2: string;
  zone2: string;
  /** "08-12-2026 20:30 to 21:00" as shown; reportingDate = 2026-12-08. */
  reporting: string;
  reportingDate: string;
  trailerType: string;
  trailerNumber: string;
  baName: string;
  status: string;
  remarks: string;
  /** Dashboard bucket of the status ("Updated and Approved" -> approved); undefined for an unknown status. */
  bucket?: DashBucket;
}

/** Everything read from the SOW List for one filter: every page, with the "Showing a to b of N entries" texts. */
export interface SowListRead {
  rows: SowListRow[];
  /** N of "Showing a to b of N entries" (0 when the list is empty). */
  total: number;
  pages: number;
  pageSize: number;
  showing: string[];
  /** The date range box ("12/01/2026 - 12/31/2026", empty = no date chosen). */
  dateRange: string;
  /** Problems met while reading (repeated IDs, pages that did not change, ...). */
  problems: string[];
}

const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * I2679 - SOW List read for the dashboard and filter tests: every page through the pagination (Next until disabled),
 * the date range (This Month / Last Month), the Plant / Lane / BA / Status filters and the trailer search.
 * Navigation to the list is the existing SowPage.open (menu SOW > SOW List).
 */
export class SowListReaderPage {
  readonly list: SowPage;

  constructor(
    readonly page: Page,
    private readonly cfg: SowDashConfig = sowDashConfig,
  ) {
    this.list = new SowPage(page);
  }

  async open(): Promise<void> {
    await this.list.open();
  }

  dateBox(): Locator {
    return this.page.locator('input[placeholder="Select date"]').first();
  }

  async dateRange(): Promise<string> {
    return (await this.dateBox().inputValue().catch(() => '')).trim();
  }

  /** Date picker range button (This Month / Last Month), then Ok if shown. Apply is separate (applyFilters). */
  async chooseRange(name: string): Promise<void> {
    await this.dateBox().click();
    const picker = this.page.locator('.md-drppicker').filter({ visible: true }).first();
    await expect(picker, 'the date range picker should open').toBeVisible({ timeout: 10_000 });
    await picker.locator('.ranges button').filter({ hasText: new RegExp(`^\\s*${esc(name)}\\s*$`, 'i') }).first().click();
    const ok = picker.locator('button').filter({ hasText: /^\s*ok\s*$/i });
    if (await ok.isVisible().catch(() => false)) await ok.click();
    await expect(picker).toBeHidden({ timeout: 5_000 }).catch(() => this.page.keyboard.press('Escape'));
  }

  /**
   * Apply button of the filter bar; waits for the list to reload. Returns what the portal sent to the server
   * (plant = locations, lanes, baIds, approvalStatus, trailerNumber, fromDate / toDate), to tell a filter that was not
   * chosen from one the server ignored.
   */
  async applyFilters(): Promise<string> {
    const answer = this.page.waitForResponse((r) => /getSOWReportListForWeb/i.test(r.url()), { timeout: 30_000 }).catch(() => undefined);
    await this.page.getByRole('button', { name: /^\s*apply\s*$/i }).click();
    const res = await answer;
    await waitForLoadingToFinish(this.page);
    try {
      const sent = JSON.parse(res?.request().postData() ?? '{}') as Record<string, unknown>;
      const keep = ['fromDate', 'toDate', 'locations', 'lanes', 'baIds', 'approvalStatus', 'trailerNumber', 'zone'];
      const out = keep
        .filter((k) => sent[k] !== undefined && sent[k] !== '' && !(Array.isArray(sent[k]) && !(sent[k] as unknown[]).length))
        .map((k) => `${k}=${JSON.stringify(sent[k])}`)
        .join(', ');
      return out || '(no filter sent)';
    } catch {
      return '(request not read)';
    }
  }

  async resetFilters(): Promise<void> {
    const answer = this.page.waitForResponse((r) => /getSOWReportListForWeb/i.test(r.url()), { timeout: 30_000 }).catch(() => undefined);
    await this.page.keyboard.press('Escape').catch(() => undefined);
    await this.page.getByRole('button', { name: /^\s*reset\s*$/i }).or(this.page.locator('button').filter({ hasText: /^\s*reset\s*$/i })).filter({ visible: true }).first().click();
    await answer;
    await waitForLoadingToFinish(this.page);
  }

  /** The multiselect filter (ng-multiselect-dropdown name=plantSelect / laneSelect / baSelect / statusSelect). */
  dropdown(name: string): Locator {
    return this.page.locator(`ng-multiselect-dropdown[name="${name}"]`).first();
  }

  async hasDropdown(name: string): Promise<boolean> {
    return this.dropdown(name).isVisible().catch(() => false);
  }

  /** Text on the dropdown button ("Select Plant" when nothing is chosen). */
  async dropdownText(name: string): Promise<string> {
    return ((await this.dropdown(name).locator('.dropdown-btn').first().innerText().catch(() => '')) || '').replace(/\s+/g, ' ').trim();
  }

  private async openDropdown(name: string): Promise<Locator> {
    const dd = this.dropdown(name);
    const list = dd.locator('.dropdown-list');
    if (!(await list.isVisible().catch(() => false))) await dd.locator('.dropdown-btn').first().click();
    await expect(list, `the ${name} dropdown should open`).toBeVisible({ timeout: 5_000 });
    return dd;
  }

  private async closeDropdown(name: string): Promise<void> {
    const list = this.dropdown(name).locator('.dropdown-list');
    if (await list.isVisible().catch(() => false)) {
      await this.page.locator('.sow-page-title').first().click().catch(() => this.page.keyboard.press('Escape'));
      await list.waitFor({ state: 'hidden', timeout: 3_000 }).catch(() => undefined);
    }
  }

  /** Options of a multiselect filter (without "Select All"). */
  async options(name: string): Promise<string[]> {
    const dd = await this.openDropdown(name);
    const texts = (await dd.locator('ul.item2 li.multiselect-item-checkbox').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim()).filter(Boolean);
    await this.closeDropdown(name);
    return texts;
  }

  /** Ticks one option of a multiselect filter (searched by its text), then closes the dropdown. Returns the option ticked. */
  async choose(name: string, option: string): Promise<string> {
    const dd = await this.openDropdown(name);
    const search = dd.locator('li.filter-textbox input[type="text"]');
    if (await search.isVisible().catch(() => false)) await search.fill(option);
    // Exact text, or the name followed by its code ("SHRI BALAJI ROADWAYS-100012345", "A002 (A002)").
    const item = dd.locator('ul.item2 li.multiselect-item-checkbox').filter({ hasText: new RegExp(`^\\s*${esc(option)}(\\s*-\\s*[\\w.]+|\\s*\\([^)]*\\))?\\s*$`, 'i') }).first();
    await expect(item, `${name}: the option "${option}" should be offered`).toBeVisible({ timeout: 5_000 });
    const text = (await item.innerText()).trim();
    if (!(await item.locator('input[type="checkbox"]').isChecked().catch(() => false))) await item.click();
    if (await search.isVisible().catch(() => false)) await search.fill('');
    await this.closeDropdown(name);
    return text;
  }

  trailerSearch(): Locator {
    return this.page.locator('input[placeholder="Search By Trailer Number"]').first();
  }

  // ---------- reading ----------

  /** "Showing 1 to 10 of 71 entries" -> {from: 1, to: 10, total: 71}; an empty list -> total 0. */
  async showing(): Promise<{ text: string; from: number; to: number; total: number }> {
    const box = this.page.getByText(/Showing\s+\d+\s+to\s+\d+\s+of\s+\d+\s+entries/i).first();
    const text = ((await box.innerText({ timeout: 5_000 }).catch(() => '')) || '').replace(/\s+/g, ' ').trim();
    const m = /Showing\s+(\d+)\s+to\s+(\d+)\s+of\s+(\d+)/i.exec(text);
    return m ? { text, from: Number(m[1]), to: Number(m[2]), total: Number(m[3]) } : { text: text || '(no "Showing" text: empty list)', from: 0, to: 0, total: 0 };
  }

  /** Rows per page (the "Show N Rows" select of the pagination). */
  async setPageSize(size: number): Promise<void> {
    const sel = this.page.locator('select.form-select').filter({ has: this.page.locator('option') }).last();
    if (!(await sel.isVisible().catch(() => false))) return;
    const current = ((await sel.locator('option:checked').innerText().catch(() => '')) || '').trim();
    if (current === String(size)) return;
    const answer = this.page.waitForResponse((r) => /getSOWReportListForWeb/i.test(r.url()), { timeout: 30_000 }).catch(() => undefined);
    await sel.selectOption({ label: String(size) });
    await answer;
    await waitForLoadingToFinish(this.page);
  }

  async pageRows(): Promise<SowListRow[]> {
    const table = this.list.table();
    const headers = (await table.locator('thead th, [role="columnheader"], mat-header-cell').allInnerTexts()).map((t) => norm(t));
    const raw = await table.locator('tbody tr').evaluateAll((trs) =>
      trs.map((tr) => Array.from(tr.querySelectorAll('td')).map((td) => (td.getAttribute('title') || td.textContent || '').replace(/\s+/g, ' ').trim())),
    );
    const col = (cells: string[], name: string) => {
      const i = headers.findIndex((h) => h === norm(name));
      return i >= 0 ? (cells[i] ?? '') : '';
    };
    return raw
      .filter((cells) => cells.length > 3 && /^\d+$/.test(cells[0] ?? ''))
      .map((c) => {
        const reporting = col(c, 'Reporting Date & Slot');
        const d = /(\d{2})-(\d{2})-(\d{4})/.exec(reporting);
        const status = col(c, 'SOW Status');
        return {
          sowId: col(c, 'SOW ID'),
          plant: col(c, 'Plant'),
          lane1: col(c, 'Lane 1'),
          zone1: col(c, 'Zone 1'),
          lane2: col(c, 'Lane 2'),
          zone2: col(c, 'Zone 2'),
          reporting,
          reportingDate: d ? `${d[3]}-${d[2]}-${d[1]}` : '',
          trailerType: col(c, 'Trailer Type'),
          trailerNumber: col(c, 'Trailer Number'),
          baName: col(c, 'BA Name'),
          status,
          remarks: col(c, 'Remarks').replace(/^[-–]$/, ''),
          bucket: this.cfg.listStatus[norm(status)],
        };
      });
  }

  /**
   * Reads EVERY page of the current list: rows of page 1, then Next until it is disabled. Checks on the way that each page
   * shows the expected "Showing a to b" and that no SOW ID repeats.
   */
  async readAll(): Promise<SowListRead> {
    await this.setPageSize(this.cfg.pageSize);
    const problems: string[] = [];
    const rows: SowListRow[] = [];
    const showing: string[] = [];
    const seen = new Set<string>();
    const first = await this.showing();
    let pages = 0;
    for (let guard = 0; guard < 500; guard++) {
      const s = await this.showing();
      const pageRows = await this.pageRows();
      pages++;
      showing.push(s.text);
      if (s.total && pageRows.length !== s.to - s.from + 1) problems.push(`Page ${pages}: "${s.text}" but ${pageRows.length} rows shown`);
      for (const r of pageRows) {
        if (seen.has(r.sowId)) problems.push(`Page ${pages}: SOW ${r.sowId} is listed again`);
        seen.add(r.sowId);
        rows.push(r);
      }
      const next = this.page.locator('ngb-pagination li.page-item').filter({ has: this.page.locator('a[aria-label="Next"]') }).first();
      const canGo = (await next.count()) > 0 && !/\bdisabled\b/.test((await next.getAttribute('class')) ?? 'disabled');
      if (!canGo || (s.total && s.to >= s.total)) break;
      const answer = this.page.waitForResponse((r) => /getSOWReportListForWeb/i.test(r.url()), { timeout: 30_000 }).catch(() => undefined);
      await next.locator('a').click();
      await answer;
      await waitForLoadingToFinish(this.page);
      const moved = await expect
        .poll(async () => (await this.showing()).from, { timeout: 15_000 })
        .toBeGreaterThan(s.from)
        .then(() => true, () => false);
      if (!moved) {
        problems.push(`Page ${pages + 1} did not open after Next ("${s.text}")`);
        break;
      }
    }
    // Back to page 1 for whatever comes next.
    const page1 = this.page.locator('ngb-pagination a.page-link').filter({ hasText: /^\s*1\s*(\(current\))?\s*$/ }).first();
    if (pages > 1 && (await page1.isVisible().catch(() => false))) {
      await page1.click().catch(() => undefined);
      await waitForLoadingToFinish(this.page);
    }
    if (first.total !== rows.length) problems.push(`"Showing ... of ${first.total} entries" but ${rows.length} rows read over ${pages} page(s)`);
    return { rows, total: first.total, pages, pageSize: this.cfg.pageSize, showing, dateRange: await this.dateRange(), problems };
  }
}
