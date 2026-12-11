/** Developer tool (read-only): opens the Indent list and dumps the search area and the result table markup. */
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
  const page = await (await browser.newContext({ viewport: { width: 1600, height: 1000 } })).newPage();
  const login = new LoginPage(page);
  await login.open(urls.loginUrl);
  await login.login(creds);
  await page.waitForURL(/dealerportal\.mllqa\.com\/Indent/i, { timeout: 60_000 });
  await waitForLoadingToFinish(page);
  await dismissCookieBanner(page);
  console.log('url:', page.url());

  const clean = (html: string) =>
    html.replace(/\s+/g, ' ').replace(/ _ng[a-z]+-[a-z0-9-]+=""/g, '').replace(/ ng-tns-c\d+-\d+/g, '').replace(/ style="[^"]*"/g, '');
  const out = path.resolve(__dirname, '..', 'reports', 'inspect');
  fs.mkdirSync(out, { recursive: true });

  const area = page.locator('body').evaluate((b) => {
    const hit = Array.from(b.querySelectorAll('*')).filter((e) => (e.childNodes.length && /select search type/i.test(Array.from(e.childNodes).filter((c) => c.nodeType === 3).map((c) => c.textContent).join(' '))));
    return hit.map((e) => (e.parentElement?.parentElement ?? e).outerHTML).join('\n---\n');
  });
  fs.writeFileSync(path.join(out, 'search-area.html'), clean(await area));
  console.log('search area html length:', clean(await area).length);
  console.log('first 1500 chars:\n', clean(await area).slice(0, 1500));

  const tableHtml = await page.locator('table').first().evaluate((t) => t.outerHTML).catch(() => '(no <table>)');
  fs.writeFileSync(path.join(out, 'indent-table.html'), clean(tableHtml).slice(0, 20000));
  console.log('headers:', JSON.stringify(await page.locator('th').allInnerTexts().catch(() => [])));
  const btn = page.locator('.dropdown-btn').filter({ hasText: 'Select Search Type' }).first();
  await btn.click();
  await page.waitForTimeout(800);
  const host = btn.locator('xpath=ancestor::ng-multiselect-dropdown[1]');
  console.log('options:', JSON.stringify(await host.locator('li').allInnerTexts()));
  console.log('search input in list:', await host.locator('.dropdown-list input[type="text"]').count());
  console.log('list html:', clean(await host.locator('.dropdown-list').evaluate((e) => e.outerHTML).catch(() => '(none)')).slice(0, 1200));
  await page.keyboard.press('Escape');
  console.log('inputs:', JSON.stringify(await page.locator('input').evaluateAll((els) => els.map((e) => ({ ph: e.getAttribute('placeholder'), type: e.getAttribute('type'), id: e.id })))));
  console.log('buttons:', JSON.stringify((await page.getByRole('button').allInnerTexts()).map((t) => t.trim()).filter(Boolean)));
  await page.screenshot({ path: path.join(out, 'indent-list.png') });
  await new HeaderPage(page).logout(creds.username).catch((e) => console.error('logout failed:', e.message.split('\n')[0]));
  await browser.close();
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
