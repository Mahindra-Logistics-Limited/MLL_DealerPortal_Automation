import * as fs from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, test } from '../../fixtures/auth.fixture';
import type { ScenarioContext } from '../../fixtures/auth.fixture';
import { sowAccessConfig, type SowAccessLogin } from '../../config/sowAccess.config';
import type { DashReport, DashRow, DashSection } from '../../utilities/report/sowDashboardHtml';
import { dismissCookieBanner, waitForLoadingToFinish } from '../../utilities/ui';
import { pageIsBlank } from '../DashboardPage';
import { PENDING, type RoleNavigation } from '../types/dealer.types';


interface MenuItem {
  text: string;
  href: string;
  x: number;
  y: number;
  visible: boolean;
}

/**
 * I2679 - ticket "SOW Menu Access Issue": one login, its side menu and the SOW pages opened by their address.
 * Expected per login in config/sowAccess.config.ts. Read-only: nothing is created.
 */
export class SowAccessFlow {
  private readonly cfg = sowAccessConfig;
  private n = 0;
  readonly report: DashReport;

  constructor(
    private readonly s: ScenarioContext,
    private readonly l: SowAccessLogin,
  ) {
    this.report = {
      kind: 'access',
      title: 'SOW menu access by company mapping and role (ticket "SOW Menu Access Issue")',
      rules: [
        'The SOW menu (Dashboard / SOW List / Reports) is shown only to logins mapped to an Outbound company with the ASOB customer (alone or with other customers), for the roles Operations, Operations Manager, Admin and IT OPS, and to every BA login.',
        'Not mapped to Outbound (MLL / Inbound only), or Outbound without ASOB (e.g. only FESOB): the SOW menu is hidden.',
        'When the menu is hidden, the SOW pages (/sow/list, /sow/dashboard, /sow/reports) must not open by their address either.',
        `This login: ${this.l.label} (${this.l.roleName}, ${this.l.company}). Expected: SOW menu ${this.l.sowVisible ? 'SHOWN and the SOW pages open' : 'HIDDEN and the SOW pages blocked'}.`,
      ],
      sections: [],
    };
  }

  private step<T>(title: string, body: () => Promise<T>): Promise<T> {
    return test.step(`Step ${++this.n}: ${title}`, body);
  }

  async run(): Promise<void> {
    const l = this.l;
    const want = l.sowVisible;
    const sec: DashSection = {
      title: `${l.label}: SOW menu ${want ? 'shown' : 'hidden'}`,
      login: l.label,
      period: `${l.roleName} · ${l.company}`,
      month: want ? 'Expected: SOW menu shown, SOW pages open' : 'Expected: SOW menu hidden, SOW pages blocked',
      tables: [],
    };
    const session = await this.step(`${l.label}: log in`, () => this.s.roles.open(l.role, { menuPath: [], postLoginMarker: PENDING, landingUrl: l.landingUrl } satisfies RoleNavigation));
    // Only the User ID in the report; the password stays in .env.
    test.info().annotations.push({ type: 'login', description: `${l.label} |  | ${session.username}` });
    const page = session.page;
    if (l.landingUrl.endsWith('/*')) {
      // No expected landing page for this role (e.g. Operations): show where the login landed, for information only.
      const landed = new URL(page.url()).pathname;
      const def = l.defaultPage ?? '-';
      const same = l.defaultPage ? landed.toLowerCase() === l.defaultPage.toLowerCase() : true;
      sec.tables.push({
        title: 'Page after login (information only - not failed)',
        columns: ['Login', 'Default page', 'Landing page', 'Same'],
        rows: [{ cells: [l.label, def, landed, same ? 'yes' : 'no - different page (not failed)'], ok: true }],
        info: true,
      });
    }
    try {
      await this.step(`${l.label}: page loaded after login (cookie bar accepted)`, () => this.ensureLoaded(page));
      await this.step(`${l.label}: side menu ${want ? 'has' : 'has no'} SOW entry`, async () => {
        await waitForLoadingToFinish(page);
        await dismissCookieBanner(page, false).catch(() => undefined);
        await page.waitForTimeout(1_500);
        sec.tables.push(await this.menuTable(page));
      });
      await this.step(`${l.label}: SOW pages by their address ${want ? 'open' : 'are blocked'}`, async () => {
        sec.tables.push(await this.urlTable(page));
      });
    } finally {
      this.close(sec);
    }
    await this.step(`${l.label}: log out`, () => this.s.roles.close(l.role));
  }

  /**
   * The portal sometimes shows only the cookie bar after the sign-in and does not draw the page. A blank page must
   * never count as "SOW menu hidden": accept the cookie bar, reload up to twice, and fail if the page stays blank.
   */
  private async ensureLoaded(page: Page): Promise<void> {
    for (let attempt = 0; attempt <= 2; attempt++) {
      if (attempt) {
        this.s.log.warn('n/a', `${this.l.label}: page still blank after the login - reload ${attempt}`);
        await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => undefined);
      }
      await waitForLoadingToFinish(page).catch(() => undefined);
      const until = Date.now() + 20_000;
      while (Date.now() < until) {
        await dismissCookieBanner(page, false).catch(() => undefined);
        if (!(await pageIsBlank(page))) return;
        await page.waitForTimeout(1_000);
      }
    }
    throw new Error(`${this.l.label}: the page did not load after the login (blank page at ${page.url()}), even after 2 reloads`);
  }

  // ---------------- side menu ----------------

  private async items(page: Page, selector: string): Promise<MenuItem[]> {
    return page.locator(selector).evaluateAll((els) =>
      els.map((e) => {
        const r = e.getBoundingClientRect();
        const st = getComputedStyle(e);
        return {
          text: (e.textContent ?? '').replace(/\s+/g, ' ').trim(),
          href: e.getAttribute('href') ?? '',
          x: r.left,
          y: r.top,
          visible: r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none',
        };
      }),
    );
  }

  /** The SOW group caption in the side menu (left column), if shown. */
  private async group(page: Page): Promise<MenuItem | undefined> {
    const all = await this.items(page, 'a, button, span, li, p, h6, mat-list-item, [role="menuitem"]');
    return all.find((i) => i.visible && i.x < this.cfg.sideMenuMaxX && this.cfg.group.test(i.text));
  }

  private async sowLinks(page: Page): Promise<MenuItem[]> {
    return (await this.items(page, 'a[href*="/sow/"], [ng-reflect-router-link*="/sow/"]')).filter((i) => i.visible && i.x < this.cfg.sideMenuMaxX);
  }

  private async menuTable(page: Page) {
    const want = this.l.sowVisible;
    let group = await this.group(page);
    let links = await this.sowLinks(page);
    // A collapsed SOW group shows its entries after a click.
    if (group && links.length < this.cfg.entries.length) {
      await page.getByText(this.cfg.group).filter({ visible: true }).first().click().catch(() => undefined);
      await page.waitForTimeout(800);
      group = await this.group(page);
      links = await this.sowLinks(page);
    }
    const top = (await this.items(page, 'a, mat-list-item, [role="menuitem"], li'))
      .filter((i) => i.visible && i.x < this.cfg.sideMenuMaxX && i.text && i.text.length < 40)
      .map((i) => i.text);
    const menuText = [...new Set(top)].join(', ') || '-';
    const rows: DashRow[] = [
      {
        cells: ['SOW group in the side menu', want ? 'shown' : 'not shown', group ? `shown ("${group.text}")` : 'not shown'],
        ok: !!group === want,
        why: want ? `the SOW menu is NOT shown to ${this.l.label}` : `the SOW menu is shown to ${this.l.label} (${this.l.company}, not Outbound with ASOB)`,
      },
    ];
    if (want) {
      for (const e of this.cfg.entries) {
        const re = new RegExp(`^\\s*${e.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'i');
        const hit = links.find((x) => re.test(x.text));
        rows.push({ cells: [`SOW > ${e}`, 'listed', hit ? `listed (${hit.href})` : 'missing'], ok: !!hit, why: `SOW > ${e} is not in the side menu of ${this.l.label}` });
      }
    } else {
      rows.push({
        cells: ['Entries linking to /sow/...', 'none', links.length ? links.map((x) => `${x.text} (${x.href})`).join(', ') : 'none'],
        ok: !links.length,
        why: `SOW entries shown to ${this.l.label}: ${links.map((x) => x.text).join(', ')}`,
      });
    }
    return {
      title: '1. Side menu',
      formula: `The side menu (left column) is read after the login${want ? '; the SOW group is opened to see its entries' : ''}.`,
      columns: ['What', 'Expected', 'Shown'],
      rows,
      notes: [`Side menu entries seen: ${menuText}`],
    };
  }

  // ---------------- SOW pages by address ----------------

  private proof(page: Page, kind: 'list' | 'dashboard' | 'reports') {
    if (kind === 'list') return page.locator('table th').filter({ hasText: /^\s*SOW ID\s*$/i }).first();
    if (kind === 'dashboard') return page.locator('[class*="sow-kpi"]').first();
    return page.getByText(/^\s*SOW Reports\s*$/i).or(page.getByText(/Export SOW report/i)).or(page.locator('input[type="file"]')).first();
  }

  private async urlTable(page: Page) {
    const want = this.l.sowVisible;
    const origin = new URL(page.url()).origin;
    const rows: DashRow[] = [];
    for (const p of this.cfg.pages) {
      await page.goto(`${origin}${p.path}`).catch(() => undefined);
      await waitForLoadingToFinish(page).catch(() => undefined);
      const opened = await this.proof(page, p.kind)
        .waitFor({ state: 'visible', timeout: want ? 20_000 : 8_000 })
        .then(() => true, () => false);
      const path = new URL(page.url()).pathname;
      const note = opened
        ? `opened (${path})`
        : `${path.startsWith(p.path) ? 'stayed on the address, page content not shown' : `redirected to ${path}`}${await this.message(page)}`;
      rows.push({
        cells: [p.name, p.path, want ? 'opens' : 'blocked', note],
        ok: opened === want,
        why: want ? `${p.name} (${p.path}) does not open for ${this.l.label}: ${note}` : `${p.name} (${p.path}) OPENS by its address for ${this.l.label} although the SOW menu must be hidden`,
      });
    }
    return {
      title: '2. SOW pages opened by their address',
      formula: 'Each SOW page is opened by typing its address. Opened = the page content is shown (SOW List: the "SOW ID" column; Dashboard: the SOW cards; Reports: the SOW Reports page).',
      columns: ['Page', 'Address', 'Expected', 'Shown'],
      rows,
    };
  }

  /** A short access-denied / not-found text on the page, if any. */
  private async message(page: Page): Promise<string> {
    const t = await page
      .getByText(/unauthori[sz]ed|access denied|not authori[sz]ed|permission|not allowed|page not found|404/i)
      .first()
      .innerText({ timeout: 1_000 })
      .catch(() => '');
    return t ? `; message: "${t.replace(/\s+/g, ' ').trim().slice(0, 120)}"` : '';
  }

  // ---------------- report ----------------

  private close(sec: DashSection): void {
    this.report.sections.push(sec);
    for (const t of sec.tables) for (const r of t.rows) {
      if (r.ok) this.s.log.pass(this.l.role, `${this.l.label} - ${t.title}: ${r.cells.join(' | ')}`);
      else this.s.log.fail(this.l.role, `${this.l.label} - ${t.title}: ${r.why ?? r.cells.join(' | ')}`);
    }
    const failed = sec.tables.flatMap((t) => t.rows.filter((r) => !r.ok).map((r) => `${t.title}: ${r.why ?? r.cells.join(' | ')}`));
    expect.soft(failed, `${this.l.label}: SOW menu access as expected`).toEqual([]);
  }

  async attach(): Promise<void> {
    const file = test.info().outputPath('sow-menu-access.json');
    fs.writeFileSync(file, JSON.stringify(this.report, null, 2));
    await test.info().attach('SOW Menu Access report', { path: file, contentType: 'application/json' });
  }
}
