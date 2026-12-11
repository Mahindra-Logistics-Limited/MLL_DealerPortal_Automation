/**
 * Developer tool (nothing is saved in the portal): fills Create Indent step 1, clicks Next, expands the fieldset,
 * then tries the Pickup Date calendar and opens the Pickup Time picker and prints/saves what it finds.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { chromium } from '@playwright/test';
import { inboundConfig } from '../config/inbound.config';
import { getCredentials, getPortalUrls } from '../config/env';
import { CreateIndentPage } from '../pages/CreateIndentPage';
import { LoginPage } from '../pages/LoginPage';
import { createScenarioData } from '../utilities/testDataFactory';
import { dismissCookieBanner, menuItem } from '../utilities/ui';

(async () => {
  const urls = getPortalUrls();
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await (await browser.newContext({ viewport: { width: 1600, height: 1000 } })).newPage();
  const login = new LoginPage(page);
  await login.open(urls.loginUrl);
  await login.login(getCredentials('customer'));
  await page.waitForLoadState('load');
  await dismissCookieBanner(page);
  await menuItem(page, 'Indent').click();
  await menuItem(page, 'Create Indent').click();
  const form = new CreateIndentPage(page);
  await form.fillIndentDetails(createScenarioData(inboundConfig));
  await form.clickNext();
  await page.locator('fieldset legend').first().click();
  await page.waitForTimeout(1000);

  const block = (c: string) => page.locator('.filter-input').filter({ has: page.locator('label', { hasText: c }) }).first();
  const clean = (html: string) =>
    html.replace(/\s+/g, ' ').replace(/ _ng[a-z]+-[a-z0-9-]+=""/g, '').replace(/ ng-tns-c\d+-\d+/g, '').replace(/ style="[^"]*"/g, '');

  // ---- Pickup Date
  const dateInput = block('Pickup Date').locator('input');
  await dateInput.click();
  await page.waitForTimeout(800);
  const cal = page.locator('.md-drppicker:not(.hidden)').first();
  console.log('calendar visible:', await cal.isVisible());
  console.log('calendar buttons:', JSON.stringify((await cal.locator('button').allInnerTexts()).map((t) => t.trim())));
  console.log('enabled day cells:', JSON.stringify((await cal.locator('td.available:not(.off):not(.disabled)').allInnerTexts()).slice(0, 6)));
  console.log('today cells:', JSON.stringify(await cal.locator('td.today').allInnerTexts()));
  const day = String(Number(new Date().toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit' })));
  await cal.locator('td.available:not(.off):not(.disabled)').filter({ hasText: new RegExp(`^\\s*${day}\\s*$`) }).first().click();
  await page.waitForTimeout(800);
  console.log('date input value after clicking day', day, ':', JSON.stringify(await dateInput.inputValue()), '| calendar still visible:', await cal.isVisible());

  // ---- Pickup Time
  const timeInput = block('Pickup Time').locator('input');
  console.log('time input before:', JSON.stringify(await timeInput.inputValue()));
  await timeInput.click();
  await page.waitForTimeout(1200);
  const html = clean(
    await page.locator('body').evaluate((b) =>
      Array.from(b.querySelectorAll('ngx-material-timepicker-container, .timepicker-overlay, .timepicker'))
        .map((e) => (e as HTMLElement).outerHTML)
        .join('\n'),
    ),
  );
  const out = path.resolve(__dirname, '..', 'reports', 'inspect');
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'timepicker.html'), html);
  console.log('timepicker html length:', html.length);
  const dial = async () => JSON.stringify(await page.locator('.timepicker-dial__control').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value)));
  const face = page.locator('.timepicker .clock-face').first();
  const clickAngle = async (fraction: number, ring = 0.8) => {
    const b = (await face.boundingBox())!;
    const r = (b.width / 2) * ring;
    const a = fraction * 2 * Math.PI;
    await page.mouse.click(b.x + b.width / 2 + r * Math.sin(a), b.y + b.height / 2 - r * Math.cos(a));
  };
  for (const h of [1, 2, 4, 5, 7, 8, 9, 10, 11, 12, 3, 6]) {
    await timeInput.click();
    await page.waitForTimeout(500);
    await clickAngle(h / 12);
    await page.waitForTimeout(400);
    console.log('clicked hour', h, '-> dial', await dial());
    await page.locator('.timepicker-button', { hasText: 'Cancel' }).click();
    await page.waitForTimeout(300);
  }
  await page.screenshot({ path: path.join(out, 'timepicker.png') });
  await browser.close();
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
