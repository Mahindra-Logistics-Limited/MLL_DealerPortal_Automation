/**
 * Throwaway developer tool: walks the LF QA login (SSO -> Login -> OTP -> Verify OTP) and prints what each screen offers
 * (inputs, buttons, company dropdown, global search) so the page object can be written from facts. Nothing is changed in the
 * application. Credentials come from .env (LFQA_USERNAME / LFQA_PASSWORD / LFQA_OTP) and are never printed; screenshots are
 * taken only before anything is typed and after login.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { chromium, type Page } from '@playwright/test';
import { getLfQaCredentials, LFQA_LOGIN_URL } from '../config/lfqa.config';

const out = path.resolve(__dirname, '..', 'reports', 'inspect');
fs.mkdirSync(out, { recursive: true });

async function dump(page: Page, tag: string): Promise<void> {
  const info = (await page.evaluate(`(function () {
    var vis = function (e) { var r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    var t = function (e) { return (e.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 70); };
    var inputs = Array.from(document.querySelectorAll('input, select, textarea')).filter(vis).map(function (e) { return e.tagName.toLowerCase() + ' type=' + (e.type || '') + ' name=' + (e.getAttribute('name') || '') + ' id=' + (e.id || '') + ' ph="' + (e.getAttribute('placeholder') || '') + '" aria="' + (e.getAttribute('aria-label') || '') + '" maxlen=' + (e.getAttribute('maxlength') || ''); });
    var buttons = Array.from(document.querySelectorAll('button, a.btn, [role=button], input[type=submit]')).filter(vis).map(function (e) { return e.tagName.toLowerCase() + ': ' + (t(e) || e.getAttribute('title') || e.getAttribute('aria-label') || e.value || ''); });
    return { url: location.href.split('?')[0], title: document.title, inputs: inputs, buttons: buttons.slice(0, 40) };
  })()`)) as { url: string; title: string; inputs: string[]; buttons: string[] };
  console.log(`\n==== ${tag} ==== ${info.url} | ${info.title}`);
  console.log('inputs :', info.inputs.join('\n         '));
  console.log('buttons:', info.buttons.join('\n         '));
}

(async () => {
  const c = getLfQaCredentials();
  const browser = await chromium.launch({ channel: 'chrome', headless: false, args: ['--start-maximized'], slowMo: 300 });
  const page = await (await browser.newContext({ viewport: null })).newPage();
  await page.goto(LFQA_LOGIN_URL, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  await dump(page, '1-login');
  await page.screenshot({ path: path.join(out, 'lfqa-1-login.png') });

  await page.locator('input[type="email"], input[type="text"], input:not([type])').first().fill(c.username);
  await page.locator('input[type="password"]').first().fill(c.password);
  await page.getByRole('button', { name: /^\s*login\s*$/i }).first().click();
  // The SSO can be slow: wait up to 40 s for the OTP step (anything with "otp" in its text) before looking.
  await page.getByText(/otp/i).first().waitFor({ state: 'visible', timeout: 40_000 }).catch(() => undefined);
  await page.waitForTimeout(1000);
  await dump(page, '2-after-login-click (OTP screen expected)');
  console.log('page text:', ((await page.locator('body').innerText().catch(() => '')) ?? '').replace(/\s+/g, ' ').slice(0, 500));

  // OTP: one box or one box per digit
  const boxes = page.locator('input[type="text"], input[type="tel"], input[type="number"], input:not([type])').filter({ hasNot: page.locator('[type=hidden]') });
  const n = await boxes.count();
  if (n >= c.otp.length) for (let i = 0; i < c.otp.length; i++) await boxes.nth(i).fill(c.otp[i]);
  else if (n >= 1) await boxes.first().fill(c.otp);
  await page.getByRole('button', { name: /verify\s*otp/i }).first().click();
  await page.waitForLoadState('load').catch(() => undefined);
  await page.waitForTimeout(6000);
  await dump(page, '3-after-verify-otp (home page expected)');
  await page.screenshot({ path: path.join(out, 'lfqa-3-home.png') });

  // company switcher candidates: anything on screen that shows the company name text
  const company = (await page.evaluate(`(function () {
    var vis = function (e) { var r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    return Array.from(document.querySelectorAll('*')).filter(function (e) { return vis(e) && e.children.length < 3 && /MAHINDRA LOGISTICS|NAVEEN/i.test(e.textContent || ''); }).slice(0, 8).map(function (e) { return e.tagName.toLowerCase() + '.' + (e.className || '').toString().slice(0, 60) + ': ' + (e.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80); });
  })()`)) as string[];
  console.log('\ncompany-name elements:\n  ' + company.join('\n  '));
  await browser.close();
})().catch((e) => {
  console.error('INSPECT FAILED:', (e as Error).message.split('\n')[0]);
  process.exit(1);
});
