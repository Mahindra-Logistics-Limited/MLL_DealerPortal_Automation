import type { Locator, Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { sowUploadConfig, type SowUploadConfig } from '../config/sowUpload.config';
import { waitForLoadingToFinish } from '../utilities/ui';
import { openSowScreen } from './SowUploadPage';

const two = (n: number) => String(n).padStart(2, '0');

/**
 * I2679 - SOW > Reports, "Export SOW report" (QA screenshot 2026-12-09): Reporting dates (range picker, shown
 * "01/12/2026 - 31/12/2026"), "<N> SOWs found for these dates", Export Excel (".xlsx · 17 columns · newest first").
 */
export class SowReportsPage {
  constructor(
    readonly page: Page,
    private readonly cfg: SowUploadConfig = sowUploadConfig,
  ) {}

  async open(): Promise<void> {
    await openSowScreen(this.page, this.cfg.reports.path);
    await expect(this.exportButton(), 'the Export SOW report screen should be shown').toBeVisible({ timeout: 60_000 });
  }

  dateBox(): Locator {
    const byLabel = this.page.getByLabel(this.cfg.reports.dateInput);
    return byLabel.or(this.page.locator('input[ngxdaterangepickermd], input.form-control').filter({ hasNot: this.page.locator('[type="file"]') })).first();
  }

  exportButton(): Locator {
    return this.page.getByRole('button', { name: this.cfg.reports.exportButton }).first();
  }

  async dateText(): Promise<string> {
    return ((await this.dateBox().inputValue().catch(() => '')) || '').trim();
  }

  /** "65 SOWs found for these dates" -> 65 (undefined while not shown). */
  async found(): Promise<{ text: string; count?: number }> {
    const box = this.page.getByText(this.cfg.reports.foundText).first();
    const text = ((await box.innerText({ timeout: 10_000 }).catch(() => '')) || '').replace(/\s+/g, ' ').trim();
    const m = this.cfg.reports.foundText.exec(text);
    return { text, count: m ? Number(m[1]) : undefined };
  }

  /** ".xlsx · 17 columns · newest first" */
  async caption(): Promise<{ text: string; columns?: number }> {
    const box = this.page.getByText(this.cfg.reports.columnsText).first();
    const text = ((await box.innerText({ timeout: 5_000 }).catch(() => '')) || '').replace(/\s+/g, ' ').trim();
    const m = this.cfg.reports.columnsText.exec(text);
    return { text, columns: m ? Number(m[1]) : undefined };
  }

  /** Dates the portal last sent to the server for the count ("getSOWReportListForWeb"): what it really uses. */
  sent = '';

  private watching = false;
  private watch(): void {
    if (this.watching) return;
    this.watching = true;
    this.page.on('request', (r) => {
      if (!/getSOWReportListForWeb/i.test(r.url())) return;
      try {
        const b = JSON.parse(r.postData() ?? '{}') as { fromDate?: string; toDate?: string };
        this.sent = `${b.fromDate ?? '?'} to ${b.toDate ?? '?'}`;
      } catch {
        /* not JSON */
      }
    });
  }

  /**
   * Sets the Reporting dates to [from, to] (YYYY-MM-DD). The box is read-only (ngx-daterangepicker, QA 2026-12-09):
   * a range button ("This Month" / "Last Month") when it gives exactly those dates, else "Custom Range" and the two
   * days clicked in the calendar; then Ok. Waits for the "SOWs found" count to reload. Returns how it was set.
   */
  async setRange(from: string, to: string, rangeName?: string): Promise<string> {
    this.watch();
    const before = (await this.found()).text;
    this.sent = '';
    await this.dateBox().click();
    const picker = this.page.locator('.md-drppicker').filter({ visible: true }).first();
    await expect(picker, 'the date range picker should open').toBeVisible({ timeout: 10_000 });
    let how = '';
    const btn = (re: RegExp) => picker.locator('button').filter({ hasText: re }).first();
    if (rangeName && (await btn(new RegExp(`^\s*${rangeName}\s*$`, 'i')).isVisible().catch(() => false))) {
      await btn(new RegExp(`^\s*${rangeName}\s*$`, 'i')).click();
      how = `range "${rangeName}" + Ok`;
    } else {
      // Custom Range: go to the month of `from` in the left calendar, click the first day, then the last day.
      await btn(/^\s*custom\s*range\s*$/i).click().catch(() => undefined);
      const label = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
      const left = picker.locator('.calendar.left, .left').first();
      for (let i = 0; i < 36; i++) {
        const shown = ((await picker.locator('th.month').first().innerText().catch(() => '')) || '').trim();
        if (shown === label(from)) break;
        const target = new Date(`${from}T00:00:00Z`).getTime();
        const now = new Date(`01 ${shown} UTC`).getTime();
        await picker.locator(target > now ? 'th.next' : 'th.prev').filter({ visible: true }).last().click();
      }
      const day = (iso: string) => left.locator('td.available:not(.off)').filter({ hasText: new RegExp(`^\s*${Number(iso.slice(8))}\s*$`) }).first();
      await day(from).click();
      await day(to).click();
      how = `Custom Range, ${fmt(from)} and ${fmt(to)} clicked + Ok`;
    }
    const ok = btn(/^\s*ok\s*$/i);
    if (await ok.isVisible().catch(() => false)) await ok.click();
    await expect(picker).toBeHidden({ timeout: 5_000 }).catch(() => this.page.keyboard.press('Escape'));
    await waitForLoadingToFinish(this.page);
    for (let i = 0; i < 20; i++) {
      const now = (await this.found()).text;
      if ((now && now !== before) || this.sent) break;
      await this.page.waitForTimeout(500);
    }
    await this.page.waitForTimeout(500);
    return how;
  }

  /** Clicks Export Excel and saves the download; undefined when the button is disabled or nothing is downloaded. */
  async export(saveDir: string): Promise<{ file?: string; name?: string; enabled: boolean; sec?: number }> {
    const btn = this.exportButton();
    const enabled = await btn.isEnabled().catch(() => false);
    if (!enabled) return { enabled };
    const start = Date.now();
    const dl = this.page.waitForEvent('download', { timeout: 120_000 }).catch(() => undefined);
    await btn.click();
    const d = await dl;
    if (!d) return { enabled };
    const name = d.suggestedFilename();
    const file = `${saveDir}/${Date.now()}-${name}`;
    await d.saveAs(file);
    return { file, name, enabled, sec: Math.round((Date.now() - start) / 100) / 10 };
  }
}

/** YYYY-MM-DD -> DD/MM/YYYY */
export function fmt(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

/** True when the box text ("01/12/2026 - 31/12/2026", or MM/DD) is the range [from, to]. */
export function sameRange(text: string, from: string, to: string): boolean {
  const ds = [...text.matchAll(/(\d{1,2})\/(\d{1,2})\/(\d{4})/g)];
  if (ds.length < 2) return false;
  const asIso = (m: RegExpMatchArray, dayFirst: boolean) => `${m[3]}-${two(+(dayFirst ? m[2] : m[1]))}-${two(+(dayFirst ? m[1] : m[2]))}`;
  return [true, false].some((df) => asIso(ds[0], df) === from && asIso(ds[1], df) === to);
}
