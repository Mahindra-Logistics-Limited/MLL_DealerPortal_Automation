import { expect, type Download, type Locator, type Page } from '@playwright/test';
import { sowConfig, type SowConfig } from '../config/sow.config';
import { SowPage } from './SowPage';
import { chooseOption, formBlock, openMenuPath, waitForLoadingToFinish } from '../utilities/ui';

const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const num = (t: string) => {
  const m = t.replace(/,/g, '').match(/\d+(\.\d+)?/);
  return m ? Number(m[0]) : NaN;
};

export interface MetricCard {
  caption: string;
  value: number;
  /** Percentage shown on the card, when it shows one. */
  percent?: number;
  /** Green / Yellow / Red / Other, from the card's colour. */
  colour: string;
  locator: Locator;
}

/**
 * I2679 - SOW features beyond the core workflow: status counts, bulk upload, vehicle tracking, audit history (on the SOW
 * page), Reports and Dashboard (their own menu entries).
 * UNVERIFIED against the live portal (menu hidden in QA): captions come from config/sow.config.ts (ext).
 */
export class SowFeaturesPage {
  readonly sow: SowPage;

  constructor(
    readonly page: Page,
    private readonly cfg: SowConfig = sowConfig,
  ) {
    this.sow = new SowPage(page, cfg);
  }

  /** A card / tile / tab whose caption starts with the text, and the first number it shows. */
  private card(caption: string, scope: Page | Locator = this.page): Locator {
    return scope
      .locator('.card, .status-card, .count-card, .tile, .dashboard-card, mat-card, [role="tab"], button, a')
      .filter({ hasText: new RegExp(`(^|\\s)${esc(caption)}(\\s|$|\\d|:)`, 'i') })
      .filter({ hasText: /\d/ })
      .last();
  }

  async readCard(caption: string, scope: Page | Locator = this.page): Promise<MetricCard> {
    const card = this.card(caption, scope);
    await expect(card, `"${caption}" card / count should be displayed`).toBeVisible({ timeout: 30_000 });
    const raw = (await card.innerText()).replace(/\s+/g, ' ').trim();
    const withoutCaption = raw.replace(new RegExp(esc(caption), 'i'), ' ');
    const pct = /(\d+(\.\d+)?)\s*%/.exec(withoutCaption);
    const value = num(withoutCaption.replace(/(\d+(\.\d+)?)\s*%/, ' '));
    const colour = await card.evaluate((el) => {
      const pick = (e: Element) => {
        const st = getComputedStyle(e);
        return [st.backgroundColor, st.borderLeftColor, st.borderTopColor, st.color];
      };
      const classify = (rgb: string) => {
        const m = rgb.match(/\d+(\.\d+)?/g);
        if (!m || m.length < 3 || (m.length > 3 && Number(m[3]) === 0)) return 'Other';
        const [r, g, b] = m.map(Number);
        if (r > 180 && g > 150 && b < 120) return 'Yellow';
        if (g > r + 40 && g >= b) return 'Green';
        if (r > g + 60 && r > b + 30) return 'Red';
        return 'Other';
      };
      const cls = (el as HTMLElement).className.toLowerCase();
      if (/\b(green|success)\b/.test(cls)) return 'Green';
      if (/\b(yellow|warning|amber)\b/.test(cls)) return 'Yellow';
      if (/\b(red|danger)\b/.test(cls)) return 'Red';
      for (const e of [el, ...Array.from(el.querySelectorAll('*')).slice(0, 25)]) for (const c of pick(e)) if (classify(c) !== 'Other') return classify(c);
      return 'Other';
    });
    return { caption, value, percent: pct ? Number(pct[1]) : undefined, colour, locator: card };
  }

  // ---------- status counts (BRD 14) ----------

  async statusCounts(): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    for (const st of Object.values(this.cfg.ui.status)) out[st] = (await this.readCard(st)).value;
    return out;
  }

  /** Total rows of the listing under the current filter: the paginator's "of N" when shown, else the rows on the page. */
  async listingTotal(): Promise<number> {
    await waitForLoadingToFinish(this.page);
    const pager = this.page.locator('.mat-mdc-paginator-range-label, .mat-paginator-range-label, .pagination-info, .dataTables_info').first();
    if (await pager.isVisible().catch(() => false)) {
      const m = /of\s+([\d,]+)/i.exec(await pager.innerText());
      if (m) return Number(m[1].replace(/,/g, ''));
    }
    const rows = this.sow.table().locator('tbody tr, mat-row');
    const texts = await rows.allInnerTexts();
    return texts.filter((t) => t.trim() && !/no (data|records)/i.test(t)).length;
  }

  // ---------- bulk upload (BRD 7) ----------

  async openUpload(): Promise<void> {
    await this.page.getByRole('button', { name: new RegExp(`^\\s*${esc(this.cfg.ext.upload.button)}\\s*$`, 'i') }).first().click();
    await waitForLoadingToFinish(this.page);
  }

  async download(trigger: Locator, what: string): Promise<Download> {
    await expect(trigger, `${what} should be available`).toBeVisible();
    const [dl] = await Promise.all([this.page.waitForEvent('download', { timeout: 60_000 }), trigger.click()]);
    return dl;
  }

  linkOrButton(name: string): Locator {
    const re = new RegExp(`^\\s*${esc(name)}\\s*$`, 'i');
    return this.page.getByRole('link', { name: re }).or(this.page.getByRole('button', { name: re })).or(this.page.locator(`[title="${name}" i]`)).first();
  }

  async uploadFile(file: string): Promise<void> {
    await this.page.locator('input[type="file"]').first().setInputFiles(file);
    const submit = this.page.getByRole('button', { name: new RegExp(`^\\s*${esc(this.cfg.ext.upload.submitButton)}\\s*$`, 'i') }).last();
    if (await submit.isVisible().catch(() => false)) await submit.click();
    await waitForLoadingToFinish(this.page, 120_000);
  }

  /** The upload summary numbers (total / successful / failed), read from "<label> ... <number>" text. */
  async uploadSummary(): Promise<{ total: number; success: number; failed: number; text: string }> {
    const u = this.cfg.ext.upload;
    const box = this.page.locator('mat-dialog-container, .modal.show, .swal2-popup, [role="dialog"], .upload-summary, .card').filter({ hasText: new RegExp(esc(u.failedLabel), 'i') }).last();
    await expect(box, 'the upload summary (total / successful / failed) should be displayed').toBeVisible({ timeout: 120_000 });
    const text = (await box.innerText()).replace(/\s+/g, ' ');
    const read = (label: string) => {
      const m = new RegExp(`${esc(label)}[^\\d]{0,30}(\\d+)`, 'i').exec(text) ?? new RegExp(`(\\d+)[^\\d]{0,10}${esc(label)}`, 'i').exec(text);
      return m ? Number(m[1]) : NaN;
    };
    return { total: read(u.totalLabel), success: read(u.successLabel), failed: read(u.failedLabel), text };
  }

  // ---------- vehicle tracking (BRD 8) ----------

  trackingView(): Locator {
    return this.page.locator('mat-dialog-container, .modal.show, [role="dialog"], .tracking, .map-container').filter({ hasText: new RegExp(this.cfg.ext.tracking.labels.map(esc).join('|'), 'i') }).last();
  }

  /** Each tracking label with the value next to it ('' when not shown). */
  async trackingValues(): Promise<Record<string, string>> {
    const view = this.trackingView();
    await expect(view, 'the vehicle tracking view should open').toBeVisible({ timeout: 60_000 });
    const text = await view.innerText();
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const out: Record<string, string> = {};
    for (const label of this.cfg.ext.tracking.labels) {
      const i = lines.findIndex((l) => l.toLowerCase().startsWith(label.toLowerCase()));
      if (i < 0) continue;
      const same = lines[i].slice(label.length).replace(/^[\s:-]+/, '');
      out[label] = same || lines[i + 1] || '';
    }
    return out;
  }

  // ---------- audit history (BRD 13) ----------

  auditView(): Locator {
    return this.page.locator('mat-dialog-container, .modal.show, [role="dialog"], .audit, .history').filter({ hasText: /audit|history/i }).last();
  }

  /** Every line of the audit history (rows of its table, else its text lines). */
  async auditEntries(): Promise<string[]> {
    const view = this.auditView();
    await expect(view, 'the audit history should open').toBeVisible({ timeout: 30_000 });
    await waitForLoadingToFinish(this.page);
    const rows = await view.locator('tbody tr, mat-row, li, .timeline-item').allInnerTexts();
    const list = rows.length ? rows : (await view.innerText()).split(/\r?\n/);
    return list.map((t) => t.replace(/\s+/g, ' ').trim()).filter(Boolean);
  }

  async closeDialog(): Promise<void> {
    const dlg = this.page.locator('mat-dialog-container, .modal.show, [role="dialog"]').last();
    const close = dlg.getByRole('button', { name: /^\s*(close|ok|cancel|×|x)\s*$/i }).or(dlg.locator('.close, [aria-label*="close" i]')).first();
    if (await close.isVisible().catch(() => false)) await close.click();
    else await this.page.keyboard.press('Escape');
    await waitForLoadingToFinish(this.page);
  }

  // ---------- reports / dashboard (own menu entries) ----------

  async openMenu(path: string[]): Promise<void> {
    // A BA lands on /sow/list with the SOW group already open: clicking "SOW" again would close it. When the SOW entry
    // (a link to /sow/...) is already visible, click it directly.
    const leaf = path[path.length - 1];
    const direct = this.page
      .locator('a[href*="/sow/"]')
      .filter({ hasText: new RegExp(`^\\s*${leaf.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'i') })
      .filter({ visible: true })
      .first();
    if (path.length > 1 && (await direct.isVisible().catch(() => false))) await direct.click();
    else await openMenuPath(this.page, path);
    await waitForLoadingToFinish(this.page);
  }

  /** Month filter: a dropdown or a month picker with that caption. */
  async chooseMonth(month: string): Promise<void> {
    const caption = this.cfg.ext.dashboard.monthFilter;
    const block = formBlock(this.page, caption);
    if (await block.locator('.dropdown-btn').isVisible().catch(() => false)) {
      await block.locator('.dropdown-btn').click();
      await block.locator('.dropdown-list li, .multiselect-item-checkbox').filter({ hasText: new RegExp(`^\\s*${esc(month)}`, 'i') }).first().click();
    } else {
      await chooseOption(this.page, this.page, caption, month);
    }
    await waitForLoadingToFinish(this.page);
  }

  /** The block of the dashboard that holds a zone (its caption and its Planned / Actual / Pending). */
  zone(name: string): Locator {
    return this.page
      .locator('.card, mat-card, .zone, .zone-card, section, .row > div')
      .filter({ hasText: new RegExp(`(^|\\s)${esc(name)}(\\s|$)`, 'i') })
      .filter({ hasText: new RegExp(this.cfg.ext.dashboard.metrics.map(esc).join('|'), 'i') })
      .last();
  }
}
