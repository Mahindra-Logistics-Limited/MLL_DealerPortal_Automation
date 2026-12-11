import { expect, type Page } from '@playwright/test';
import { sowDashConfig, type DashBucket, type SowDashConfig } from '../config/sowDashboard.config';
import { dismissCookieBanner, waitForLoadingToFinish } from '../utilities/ui';

export type CardKind = 'total' | DashBucket;

export interface DashCard {
  kind: CardKind;
  label: string;
  value: number | null;
  /** "38%" -> 38 (not on the total card). */
  share: number | null;
  /** Width of the card's progress bar in % (style width). */
  bar: number | null;
  /** Month under the total ("December 2026"). */
  month: string;
}

export interface DashZone {
  name: string;
  /** "1 of 4 approved" -> approved 1, total 4. */
  approved: number | null;
  total: number | null;
  ringText: number | null;
  /** Ring arc length / circumference x 100. */
  ringArc: number | null;
  pill: string;
  /** Approved / Waiting / Rejected / Expired counts under the bar. */
  counts: Partial<Record<DashBucket, number>>;
  /** Bar segment widths in % by bucket (from each segment's title). */
  bars: Partial<Record<DashBucket, number>>;
}

export interface DashDonut {
  title: string;
  subtitle: string;
  centre: number | null;
  aria: string;
  legend: { bucket: DashBucket | undefined; name: string; count: number | null; share: number | null }[];
  /** Arc of each coloured segment as % of the ring (stroke-dasharray length / circumference). */
  arcs: { colour: string; share: number }[];
}

export interface DashRead {
  month: string;
  zoneTitle: string;
  cards: DashCard[];
  zones: DashZone[];
  donut: DashDonut | null;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const monthName = (year: number, month: number) => `${MONTHS[month - 1]} ${year}`;

/** I2679 - SOW Dashboard (menu SOW > Dashboard, /sow/dashboard): month picker, KPI cards, zone tiles, approval donut. */
export class SowDashboardPage {
  constructor(
    readonly page: Page,
    private readonly cfg: SowDashConfig = sowDashConfig,
  ) {}

  /** Opens the dashboard from the side menu (SOW > Dashboard), by its address only when the menu link cannot be used. */
  async open(): Promise<void> {
    await waitForLoadingToFinish(this.page);
    await dismissCookieBanner(this.page, false);
    if (!new URL(this.page.url()).pathname.toLowerCase().endsWith(this.cfg.dashboardPath)) {
      const link = this.page.locator(`a[href$="${this.cfg.dashboardPath}"]`).first();
      if (!(await link.isVisible().catch(() => false))) {
        await this.page.getByText(/^\W*SOW\W*$/).filter({ visible: true }).first().click({ timeout: 5_000 }).catch(() => undefined);
        await link.waitFor({ state: 'visible', timeout: 5_000 }).catch(() => undefined);
      }
      let clicked = (await link.isVisible().catch(() => false)) && (await link.click({ timeout: 5_000 }).then(() => true, () => false));
      if (!clicked && (await link.count())) clicked = await link.dispatchEvent('click').then(() => true, () => false);
      if (clicked) await this.page.waitForURL(/\/sow\/dashboard\/?(\?|$)/, { timeout: 15_000 }).catch(() => (clicked = false));
      if (!clicked) {
        console.warn('[sow-dashboard] menu SOW > Dashboard could not be clicked; opening the dashboard by its address');
        await this.page.goto(new URL(this.cfg.dashboardPath, this.page.url()).href);
      }
    }
    await waitForLoadingToFinish(this.page);
    await expect(this.page.locator('.sow-kpi-grid, .sow-kpi').first(), 'the SOW Dashboard cards should be displayed').toBeVisible({ timeout: 60_000 });
  }

  async month(): Promise<string> {
    return (await this.page.locator('input[placeholder="Select month"]').first().inputValue().catch(() => '')).trim();
  }

  /** Month picker: year arrows until the year shows, the month button ("November 2026"), Ok. Waits for the new data. */
  async selectMonth(year: number, month: number): Promise<void> {
    const want = monthName(year, month);
    if ((await this.month()) === want) return;
    await this.page.locator('input[placeholder="Select month"]').first().click();
    const panel = this.page.locator('.cdk-overlay-container .mat-datepicker-content').first();
    await expect(panel, 'the month picker should open').toBeVisible({ timeout: 10_000 });
    for (let i = 0; i < 20; i++) {
      const shown = Number(((await panel.locator('.sow-mp-year, .mat-calendar-period-button').first().innerText().catch(() => '')) || '').replace(/\D/g, ''));
      if (!shown || shown === year) break;
      await panel.getByRole('button', { name: shown > year ? 'Previous year' : 'Next year' }).click();
    }
    const answer = this.page.waitForResponse((r) => /getSOWReportForWeb/i.test(r.url()), { timeout: 30_000 }).catch(() => undefined);
    await panel.locator(`button[aria-label="${want}"]`).click();
    const ok = panel.getByRole('button', { name: /^\s*ok\s*$/i });
    if (await ok.isVisible().catch(() => false)) await ok.click();
    await answer;
    await waitForLoadingToFinish(this.page);
    await expect.poll(() => this.month(), { message: `the dashboard month should become ${want}`, timeout: 15_000 }).toBe(want);
    await this.page.waitForTimeout(500); // the cards re-render after the data arrives
  }

  /** Everything the dashboard shows for the month selected. */
  async read(): Promise<DashRead> {
    const page = this.page;
    const cards = await page.locator('.sow-kpi').evaluateAll((els) =>
      els.map((e) => {
        const cls = e.className;
        const kind = (/sow-kpi-(total|pending|approved|rejected|expired)\b/.exec(cls)?.[1] ?? 'total') as string;
        const txt = (sel: string) => (e.querySelector(sel)?.textContent ?? '').replace(/\s+/g, ' ').trim();
        const n = (t: string) => (/-?\d+(\.\d+)?/.test(t) ? Number(/-?\d+(\.\d+)?/.exec(t)![0]) : null);
        const bar = (e.querySelector('.sow-kpi-bar span') as HTMLElement | null)?.style.width ?? '';
        return { kind, label: txt('.sow-kpi-label'), value: n(txt('.sow-kpi-value')), share: n(txt('.sow-kpi-share')), bar: n(bar), month: txt('.sow-kpi-month') };
      }),
    );
    const zones = await page.locator('.sow-ring-tile').evaluateAll((els, labels) =>
      els.map((e) => {
        const txt = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
        const n = (t: string) => (/-?\d+(\.\d+)?/.test(t) ? Number(/-?\d+(\.\d+)?/.exec(t)![0]) : null);
        const sub = /(\d+)\s*of\s*(\d+)/i.exec(txt(e.querySelector('.sow-ring-sub')));
        const arcEl = e.querySelectorAll('svg.sow-ring circle')[1];
        const dash = (arcEl?.getAttribute('stroke-dasharray') ?? '').split(/[\s,]+/).map(Number);
        const r = Number(arcEl?.getAttribute('r') ?? 36);
        const counts: Record<string, number> = {};
        for (const s of Array.from(e.querySelectorAll('.sow-ring-counts span'))) {
          const t = txt(s);
          for (const [bucket, label] of Object.entries(labels as Record<string, string>)) if (new RegExp(`^${label}\\b`, 'i').test(t)) counts[bucket] = n(t.slice(label.length)) ?? 0;
        }
        const bars: Record<string, number> = {};
        for (const s of Array.from(e.querySelectorAll('.sow-ring-bar span')) as HTMLElement[]) {
          const t = s.getAttribute('title') ?? '';
          const w = Number((s.style.width || '').replace('%', ''));
          for (const [bucket, label] of Object.entries(labels as Record<string, string>)) {
            const alt = bucket === 'pending' ? 'Waiting approval' : label;
            if (new RegExp(`^(${label}|${alt})\\b`, 'i').test(t)) bars[bucket] = w;
          }
        }
        return {
          name: txt(e.querySelector('.sow-ring-name')),
          approved: sub ? Number(sub[1]) : null,
          total: sub ? Number(sub[2]) : null,
          ringText: n(txt(e.querySelector('.sow-ring-text'))),
          ringArc: arcEl && dash[0] >= 0 ? Math.round((dash[0] / (2 * Math.PI * r)) * 1000) / 10 : null,
          pill: txt(e.querySelector('.sow-ring-pill')),
          counts,
          bars,
        };
      }),
      this.cfg.zoneCountLabels,
    );
    const panel = page.locator('.sow-donut-panel').first();
    let donut: DashDonut | null = null;
    if (await panel.isVisible().catch(() => false)) {
      donut = await panel.evaluate((e, names) => {
        const txt = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
        const svg = e.querySelector('svg.sow-donut-svg');
        const segs = Array.from(e.querySelectorAll('circle.sow-donut-seg'));
        const arcs = segs.map((c) => {
          const r = Number(c.getAttribute('r') ?? 76);
          const len = Number((c.getAttribute('stroke-dasharray') ?? '0').split(/[\s,]+/)[0]);
          return { colour: (c.getAttribute('stroke') ?? '').toLowerCase(), share: Math.round((len / (2 * Math.PI * r)) * 1000) / 10 };
        });
        const legend = Array.from(e.querySelectorAll('.sow-donut-row')).map((li) => {
          const name = txt(li.querySelector('.sow-donut-name'));
          const cnt = txt(li.querySelector('.sow-donut-count'));
          const m = /(\d+)\D+?(\d+(?:\.\d+)?)\s*%/.exec(cnt);
          const bucket = Object.entries(names as Record<string, string>).find(([, v]) => v.toLowerCase() === name.toLowerCase())?.[0];
          return { bucket, name, count: m ? Number(m[1]) : null, share: m ? Number(m[2]) : null };
        });
        const centre = /(\d+(?:\.\d+)?)\s*%/.exec(txt(e.querySelector('.sow-donut-value')));
        return { title: txt(e.querySelector('.sow-section-title')), subtitle: txt(e.querySelector('.sow-section-sub')), centre: centre ? Number(centre[1]) : null, aria: svg?.getAttribute('aria-label') ?? '', legend, arcs };
      }, this.cfg.donutLabels) as DashDonut;
    }
    const zoneTitle = ((await page.locator('#sowRingZoneTitle, .sow-rings .sow-section-title').first().innerText().catch(() => '')) || '').trim();
    return { month: await this.month(), zoneTitle, cards: cards as DashCard[], zones: zones as DashZone[], donut };
  }

  /**
   * Clicks a KPI card (its arrow opens the SOW List filtered by month and status). Returns false when the card does not
   * open the SOW List (QA: a card showing 0 SOWs does not open it).
   */
  async openCard(kind: CardKind, timeoutMs = 20_000): Promise<boolean> {
    await this.page.locator(`.sow-kpi-${kind}`).first().click();
    const opened = await this.page.waitForURL(/\/sow\/list/, { timeout: timeoutMs }).then(() => true, () => false);
    if (opened) await waitForLoadingToFinish(this.page);
    return opened;
  }
}
