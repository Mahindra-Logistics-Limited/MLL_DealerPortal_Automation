import { expect, type Locator, type Page } from '@playwright/test';
import { redact } from '../src/core/logger';
import type { Credentials } from '../config/env';
import { dismissCookieBanner } from '../utilities/ui';

/**
 * SSO login page. Locators below were taken from the real page (https://login.mllqa.com/sso/login?client_id=dealerapp):
 * form#loginform with input#login-username, input#login-password and button#login.
 * The page also contains two hidden OTP fields (#login-otp, #session-otp) which are not automated.
 */
export class LoginPage {
  readonly username: Locator;
  readonly password: Locator;
  readonly submit: Locator;
  readonly loginOtp: Locator;
  readonly sessionOtp: Locator;
  readonly form: Locator;

  constructor(private readonly page: Page) {
    this.form = page.locator('#loginform');
    this.username = page.locator('#login-username');
    this.password = page.locator('#login-password');
    this.submit = page.locator('#login');
    this.loginOtp = page.locator('#login-otp');
    this.sessionOtp = page.locator('#session-otp');
  }

  async open(loginUrl: string): Promise<void> {
    await this.page.goto(loginUrl, { waitUntil: 'domcontentloaded' });
    await expect(this.username, 'login page should show the username field').toBeVisible();
    await expect(this.password).toBeVisible();
    // The cookie bar is sometimes shown at the bottom before the login: accept it so it cannot cover the form.
    await dismissCookieBanner(this.page, false).catch(() => undefined);
  }

  /**
   * Enters the credentials and waits for one of two outcomes: the browser leaves the SSO login page (success),
   * or an OTP prompt appears (not supported: fails with a clear message). Anything else times out with the
   * visible text of the form, never with the values typed.
   */
  async login(creds: Credentials, timeoutMs = 45_000): Promise<void> {
    await dismissCookieBanner(this.page, false).catch(() => undefined);
    await this.username.fill(creds.username);
    await this.password.fill(creds.password);
    await this.submit.click();

    const state = async () => {
      if (!/\/sso\/login/i.test(this.page.url())) return 'LEFT_LOGIN';
      if ((await this.loginOtp.isVisible()) || (await this.sessionOtp.isVisible())) return 'OTP_REQUIRED';
      return 'WAITING';
    };
    try {
      await expect.poll(state, { timeout: timeoutMs, message: 'waiting for login to complete' }).not.toBe('WAITING');
    } catch {
      // Show what the server answered. If the login form is gone (for example a plain-text/JSON error), show the page text.
      const formText = await this.form.innerText().catch(() => '');
      const bodyText = formText.trim() ? formText : await this.page.locator('body').innerText().catch(() => '');
      const shown = redact(bodyText).replace(/\s+/g, ' ').trim().slice(0, 400);
      throw new Error(`Login did not complete within ${timeoutMs / 1000}s at ${this.page.url().split('?')[0]}. Page text: "${shown || '(blank page)'}"`);
    }
    if ((await state()) === 'OTP_REQUIRED') {
      throw new Error('Login asks for a One Time Password (OTP). OTP login is not automated; use a test user that does not require OTP.');
    }
  }
}
