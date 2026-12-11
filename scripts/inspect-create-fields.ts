/** Throwaway developer tool (nothing is saved): lists the Vehicle / Driver / BA / GPS options of the Create Indent form. */
import { chromium, type Page } from '@playwright/test';
import { inboundConfig } from '../config/inbound.config';
import { getCredentials, getPortalUrls } from '../config/env';
import { CreateIndentPage } from '../pages/CreateIndentPage';
import { LoginPage } from '../pages/LoginPage';
import { createScenarioData } from '../utilities/testDataFactory';
import { dismissCookieBanner, menuItem } from '../utilities/ui';

async function options(page: Page, caption: string, type?: string): Promise<void> {
  const wrapper = page.locator(`xpath=//label[normalize-space()="${caption}"]/ancestor::*[.//ng-multiselect-dropdown][1]//ng-multiselect-dropdown`).first();
  await wrapper.locator('.dropdown-btn').click();
  await page.waitForTimeout(1000);
  const s = wrapper.locator('input[aria-label="multiselect-search"]').first();
  const hasSearch = await s.isVisible().catch(() => false);
  if (type && hasSearch) {
    await s.fill('');
    await s.pressSequentially(type, { delay: 40 });
    await page.waitForTimeout(1500);
  }
  const texts = (await wrapper.locator('li').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim()).filter(Boolean);
  console.log(`[${caption}]${type ? ` typed "${type}"` : ''} searchBox=${hasSearch} -> ${texts.length} option(s): ${texts.slice(0, 40).join(' | ')}`);
  await wrapper.locator('.dropdown-btn').click().catch(() => undefined);
  await page.waitForTimeout(400);
}

(async () => {
  const urls = getPortalUrls();
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await (await browser.newContext({ viewport: { width: 1600, height: 1400 } })).newPage();
  const login = new LoginPage(page);
  await login.open(urls.loginUrl);
  await login.login(getCredentials('customer', 'inbound'));
  await page.waitForLoadState('load');
  await dismissCookieBanner(page);
  await menuItem(page, 'Indent').click();
  await menuItem(page, 'Create Indent').click();
  await new CreateIndentPage(page).fillIndentDetails(createScenarioData(inboundConfig));
  await options(page, 'Select Vehicle');
  await options(page, 'Select Vehicle', 'HR46F1227');
  await options(page, 'Select Driver');
  await options(page, 'Select Driver', 'naveen1990');
  await options(page, 'Select BA');
  await options(page, 'Select BA', 'SHRI BALAJI');
  await options(page, 'Select GPS Device');
  await options(page, 'Select GPS Device', 'MMI26169');
  await browser.close();
})();
