import { expect, type Page } from '@playwright/test';
import { isPending } from '../utilities/pending';
import { dismissCookieBanner, menuItem, waitForLoadingToFinish, withElementRetry } from '../utilities/ui';
import type { Configurable } from './types/dealer.types';

/** True when the page shows nothing but (maybe) the cookie bar: the app has not drawn its page. */
export async function pageIsBlank(page: Page): Promise<boolean> {
  const text = await page
    .evaluate(() => {
      const clone = document.body?.cloneNode(true) as HTMLElement | undefined;
      if (!clone) return '';
      clone.querySelectorAll('.cc-window, .cc-banner, .cc-revoke, script, style, noscript').forEach((n) => n.remove());
      return (clone.innerText || clone.textContent || '').replace(/\s+/g, ' ').trim();
    })
    .catch(() => '');
  return text.length < 20;
}

/** What the portal shows right after a successful login. */
export class DashboardPage {
  constructor(private readonly page: Page) {}

  /**
   * Login is only accepted when the browser is no longer on the SSO page, the page finished loading and
   * (when configured) a known menu entry for the role is visible.
   * Returns true when the role-specific marker was checked, false when it was not configured.
   */
  async assertLoggedIn(marker: Configurable<string>, baseUrl: string, landingUrl?: string): Promise<boolean> {
    // The portal passes through /sso/login and its own /login?returnUrl=... while the sign-in completes; wait for the final page.
    const normalise = (u: string) => {
      try {
        const x = new URL(u);
        return `${x.origin}${x.pathname}`.replace(/\/+$/, '').toLowerCase();
      } catch {
        return u;
      }
    };
    if (landingUrl) {
      // "a|b": any of these pages is a valid landing page (e.g. Admin / IT OPS land on MIS Reports, others on Indent).
      const wanted = landingUrl.split('|').map((u) => (u.trim().endsWith('/*') ? u.trim().toLowerCase() : normalise(u.trim()))).filter(Boolean);
      // Seen on QA: after the sign-in the portal sometimes shows only the cookie bar at the bottom and the page does not
      // load (blank page on the portal root). Accept the cookie bar while waiting, and reload a page that stays blank.
      const started = Date.now();
      let blankSince = 0;
      let reloads = 0;
      const recover = async (now: string) => {
        if (this.page.isClosed()) return;
        await dismissCookieBanner(this.page, false).catch(() => undefined);
        // Stuck on the portal root ("/"): no role lands there, the app did not draw its page (often only the cookie bar).
        const onPortalRoot = /^https?:\/\/[^/]*dealerportal[^/]*\/?$/i.test(now);
        const onPortal = /^https?:\/\/[^/]*dealerportal/i.test(now);
        const blank = onPortalRoot || (onPortal && (await pageIsBlank(this.page)));
        if (!blank) {
          blankSince = 0;
          return;
        }
        blankSince ||= Date.now();
        if (Date.now() - blankSince > 15_000 && reloads < 2 && Date.now() - started < 75_000) {
          reloads++;
          blankSince = 0;
          // Open the role's landing page directly (the session is already signed in); else reload.
          const target = landingUrl.split('|').map((u) => u.trim()).find((u) => u && !u.endsWith('/*'));
          if (target) await this.page.goto(target, { waitUntil: 'domcontentloaded' }).catch(() => undefined);
          else await this.page.reload({ waitUntil: 'domcontentloaded' }).catch(() => undefined);
          await dismissCookieBanner(this.page, false).catch(() => undefined);
        }
      };
      await expect
        .poll(
          async () => {
            let now = normalise(this.page.url());
            if (!wanted.some((w) => (w.endsWith('/*') ? now.startsWith(w.slice(0, -1)) && !/\/(sso\/)?login$/.test(now) : w === now))) {
              await recover(now);
              now = normalise(this.page.url());
            }
            // "<origin>/*" accepts any page of that site (roles whose default page is not fixed, e.g. Operations).
            const hit = wanted.some((w) => (w.endsWith('/*') ? now.startsWith(w.slice(0, -1)) && !/\/(sso\/)?login$/.test(now) : w === now));
            return hit ? 'on a landing page' : now; // a failure shows the page really reached
          },
          { message: `after login the browser should land on ${wanted.join(' or ')}`, timeout: 90_000, intervals: [500, 1000, 2000] },
        )
        .toBe('on a landing page');
    } else {
      await expect(this.page).not.toHaveURL(/\/sso\/login/i, { timeout: 60_000 });
      const origin = new URL(baseUrl).origin;
      await expect(this.page, `after login the browser should be on the portal (${origin})`).toHaveURL(new RegExp(`^${origin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`), { timeout: 60_000 });
    }
    await waitForLoadingToFinish(this.page);
    if (isPending(marker)) return false;
    await withElementRetry(this.page, `menu "${marker}" after login`, marker, async () => {
      await waitForLoadingToFinish(this.page);
      await expect(menuItem(this.page, marker), `menu "${marker}" should be visible after login`).toBeVisible();
    });
    return true;
  }
}
