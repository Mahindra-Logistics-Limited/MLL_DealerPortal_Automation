import type { Locator, Page } from '@playwright/test';
import { redact } from '../core/logger';
import { DashboardPage } from './DashboardPage';

export class LoginFailedError extends Error {
  constructor(message: string) {
    super(redact(message));
    this.name = 'LoginFailedError';
  }
}

/**
 * THE one and only login implementation.
 * If the login screen changes, change the locators/steps in this file and nothing else.
 */
export class LoginPage {
  readonly usernameInput: Locator;
  readonly passwordInput: Locator;
  readonly submitButton: Locator;
  readonly errorMessage: Locator;

  constructor(private readonly page: Page) {
    this.usernameInput = page.getByTestId('username');
    this.passwordInput = page.getByTestId('password');
    this.submitButton = page.getByTestId('login-submit');
    this.errorMessage = page.getByTestId('login-error');
  }

  async open(): Promise<void> {
    await this.page.goto('/login');
  }

  async login(username: string, password: string): Promise<void> {
    await this.usernameInput.fill(username);
    await this.passwordInput.fill(password);
    await this.submitButton.click();
  }

  /** Login + prove the Dashboard is displayed. Any problem becomes a LoginFailedError without credentials in it. */
  async loginAndVerifyDashboard(creds: { username: string; password: string }): Promise<void> {
    try {
      await this.open();
      await this.login(creds.username, creds.password);
      await new DashboardPage(this.page).assertLoaded();
    } catch (e) {
      const shown = (await this.errorMessage.isVisible().catch(() => false))
        ? ` Application said: "${await this.errorMessage.innerText()}".`
        : '';
      throw new LoginFailedError(`Login failed or Dashboard was not displayed.${shown} Cause: ${(e as Error).message.split('\n')[0].replace(/\u001b\[[0-9;]*m/g, '')}`);
    }
  }

  /** Screenshot with the credential fields blacked out. */
  async maskedScreenshot(path: string): Promise<void> {
    await this.page.screenshot({ path, fullPage: true, mask: [this.usernameInput, this.passwordInput] }).catch(() => undefined);
  }
}
