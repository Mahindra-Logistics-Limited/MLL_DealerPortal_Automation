/** Developer tool (read-only): opens View LR Details of the first indent in the list and dumps what it shows. */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { chromium } from '@playwright/test';
import { getCredentials, getPortalUrls } from '../config/env';
import { HeaderPage } from '../pages/HeaderPage';
import { LoginPage } from '../pages/LoginPage';
import { dismissCookieBanner, waitForLoadingToFinish } from '../utilities/ui';

(async () => {
  const urls = getPortalUrls();
  const creds = getCredentials('customer');
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await (await browser.newContext({ viewport: { width: 1700, height: 1000 } })).newPage();
  const out = path.resolve(__dirname, '..', 'reports', 'inspect');
  fs.mkdirSync(out, { recursive: true });
  const clean = (html: string) =>
    html.replace(/\s+/g, ' ').replace(/ _ng[a-z]+-[a-z0-9-]+=""/g, '').replace(/ ng-tns-c\d+-\d+/g, '').replace(/ style="[^"]*"/g, '');
  try {
    const login = new LoginPage(page);
    await login.open(urls.loginUrl);
    await login.login(creds);
    await page.waitForURL(/dealerportal\.mllqa\.com\/Indent/i, { timeout: 60_000 });
    await waitForLoadingToFinish(page);
    await dismissCookieBanner(page);

    const row = page.locator('table tbody tr').first();
    console.log('first row text:', JSON.stringify((await row.innerText()).replace(/\s+/g, ' ')));
    const actionCell = row.locator('td').last();
    console.log('action cell html:', clean(await actionCell.evaluate((e) => e.innerHTML)).slice(0, 1500));

    const before = page.url();
    const clickable = actionCell.locator('button[title="View LR Details"]');
    await clickable.click({ timeout: 5000 }).catch((e) => console.log('click failed:', e.message.split('\n')[0]));
    await page.waitForTimeout(2500);
    await waitForLoadingToFinish(page).catch(() => undefined);
    console.log('url before/after:', before, page.url());
    const dialog = page.locator('[role="dialog"]:visible, .modal.show, mat-dialog-container').last();
    const area = (await dialog.isVisible().catch(() => false)) ? dialog : page.locator('body');
    const text = await area.innerText();
    console.log('--- TEXT OF', (await dialog.isVisible().catch(() => false)) ? 'DIALOG' : 'PAGE', '---\n' + text.slice(0, 4000));
    fs.writeFileSync(path.join(out, 'lr-details.html'), clean(await area.evaluate((e) => e.outerHTML)).slice(0, 60000));
    await page.screenshot({ path: path.join(out, 'lr-details.png'), fullPage: true });
  } catch (e) {
    console.error('inspect failed:', (e as Error).message.split('\n')[0]);
  } finally {
    await new HeaderPage(page).logout(creds.username).catch((e) => console.error('logout failed:', e.message.split('\n')[0]));
    await browser.close();
  }
})();
