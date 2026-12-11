/**
 * Developer tool: logs in as a role (read-only, creates nothing) and saves the accessibility tree and a cleaned
 * copy of the HTML of the page it lands on, optionally after clicking menu captions. Used to write real locators.
 *
 *   npx tsx scripts/inspect-portal.ts customer "Indent"
 * Output: reports/inspect/<role>-<n>.aria.txt and .html (git-ignored; may contain business data, do not share).
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { chromium } from '@playwright/test';
import { getCredentials, getPortalUrls } from '../config/env';
import { LoginPage } from '../pages/LoginPage';
import type { Role } from '../pages/types/dealer.types';

(async () => {
  const role = (process.argv[2] ?? 'customer') as Role;
  const clicks = process.argv.slice(3);
  const urls = getPortalUrls();
  const browser = await chromium.launch({ channel: process.env.BROWSER === 'chromium' ? undefined : 'chrome', headless: process.env.HEADLESS === 'true' });
  const page = await (await browser.newContext({ viewport: { width: 1600, height: 1000 } })).newPage();
  const login = new LoginPage(page);
  await login.open(urls.loginUrl);
  await login.login(getCredentials(role));
  await page.waitForLoadState('load');
  await page.getByRole('button', { name: 'Accept all cookies' }).first().click({ timeout: 5000 }).catch(() => undefined);

  const out = path.resolve(__dirname, '..', 'reports', 'inspect');
  fs.mkdirSync(out, { recursive: true });
  const dump = async (n: number) => {
    await page.waitForTimeout(1500); // inspection only
    fs.writeFileSync(path.join(out, `${role}-${n}.aria.txt`), `URL: ${page.url().split('?')[0]}\n` + (await page.locator('body').ariaSnapshot()));
    const html = await page.evaluate(() => {
      const c = document.body.cloneNode(true) as HTMLElement;
      c.querySelectorAll('script,style,svg,link,noscript').forEach((e) => e.remove());
      return c.innerHTML.replace(/\s+/g, ' ');
    });
    fs.writeFileSync(path.join(out, `${role}-${n}.html`), html);
    console.log(`saved ${role}-${n} at ${page.url().split('?')[0]}`);
  };
  await dump(0);
  let n = 0;
  for (const caption of clicks) {
    await page.getByText(caption, { exact: true }).first().click();
    await page.waitForLoadState('load');
    await dump(++n);
  }
  await browser.close();
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
