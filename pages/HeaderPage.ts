import { expect, type Locator, type Page } from '@playwright/test';
import { dismissCookieBanner } from '../utilities/ui';

/**
 * Top-right user menu: the Logout entry is only displayed after the logged-in user name is clicked.
 * The menu is found by the user name shown in the header (the name the user logs in with).
 * UNVERIFIED on the live portal: the exact element behind the name and the Logout caption come from the description
 * "click the username (top right) -> dropdown -> Logout". Fix here only if the real header differs.
 */
export class HeaderPage {
  constructor(private readonly page: Page) {}

  userMenu(username: string): Locator {
    // I2679 BA logins sign in with an e-mail, but the header shows the portal user name (e.g. bamllmobile_...):
    // then use the header's user-name trigger (.login_user_name). Other logins are unchanged.
    if (username.includes('@')) return this.page.locator('.login_user_name').or(this.page.getByText(username, { exact: true })).first();
    return this.page.getByText(username, { exact: true }).first();
  }

  logoutEntry(): Locator {
    return this.page
      .getByRole('menuitem', { name: /^\s*logout\s*$/i })
      .or(this.page.getByRole('link', { name: /^\s*logout\s*$/i }))
      .or(this.page.getByRole('button', { name: /^\s*logout\s*$/i }))
      .or(this.page.getByText(/^\s*logout\s*$/i))
      .first();
  }

  /**
   * Logs out whatever state a passed or failed test left the page in (open popup, Preview dialog, cookie banner,
   * an already-open dropdown). Two attempts: the second one starts from a cleaned-up page.
   * Returns once the browser is back on the SSO login page; otherwise throws.
   */
  async logout(username: string): Promise<void> {
    if (this.page.isClosed()) throw new Error('the browser page is already closed, so the application session could not be ended by Logout');
    let lastError: Error | undefined;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        // Last resort: a popup that cannot be closed (stuck Indent Preview, backdrop) is thrown away by reloading the
        // page. The login session survives a reload, so Logout is still possible afterwards.
        if (attempt === 3) await this.page.reload({ waitUntil: 'load' });
        await this.clearObstacles();
        const menu = this.userMenu(username);
        await expect(menu, 'the logged-in user name should be visible in the top-right corner').toBeVisible({ timeout: 15_000 });
        await this.press(menu, attempt);
        const entry = this.logoutEntry();
        await expect(entry, 'Logout should appear after clicking the user name').toBeVisible({ timeout: 10_000 });
        await this.press(entry, attempt);
        await expect(this.page, 'after Logout the browser should return to the SSO login page').toHaveURL(/\/sso\/login/i, { timeout: 30_000 });
        return;
      } catch (e) {
        lastError = e as Error;
      }
    }
    throw lastError!;
  }

  /** First attempt: a normal user-like click. Second attempt: click event sent straight to the element, even if something covers it. */
  private async press(target: Locator, attempt: number): Promise<void> {
    if (attempt !== 2) await target.click({ timeout: 8000 });
    else await target.dispatchEvent('click');
  }

  /** Visible popups: Bootstrap/Material/CDK dialogs and modals, never the cookie consent bar. */
  private openPopups(): Locator {
    return this.page
      .locator('[role="dialog"]:visible, .modal.show, .modal-dialog:visible, mat-dialog-container, .cdk-overlay-pane:visible')
      .filter({ hasNot: this.page.locator('[aria-label="cookieconsent"], .cc-window') });
  }

  /**
   * Closes things that can cover the header: cookie banners and popups (such as the Indent Preview that a failed run
   * leaves open). Each round presses the popup's own Cancel/Close/X, then Escape, then clicks the backdrop, until no
   * popup is left.
   */
  private async clearObstacles(): Promise<void> {
    await dismissCookieBanner(this.page, false);
    for (let round = 0; round < 5 && (await this.openPopups().first().isVisible().catch(() => false)); round++) {
      const popup = this.openPopups().last();
      const closer = popup
        .getByRole('button', { name: /^\s*(cancel|close|×|x|no)\s*$/i })
        .or(popup.locator('[aria-label="Close" i], [aria-label="close" i], button.close, .btn-close, .close, [data-dismiss="modal"], [data-bs-dismiss="modal"], mat-icon:has-text("close")'))
        .first();
      if (await closer.isVisible().catch(() => false)) {
        await closer.click({ timeout: 3000 }).catch(() => closer.dispatchEvent('click').catch(() => undefined));
      } else {
        await this.page.keyboard.press('Escape');
      }
      await this.openPopups().first().waitFor({ state: 'hidden', timeout: 2000 }).catch(() => undefined);
      if (await this.openPopups().first().isVisible().catch(() => false)) {
        await this.page.keyboard.press('Escape');
        await this.page.locator('.modal-backdrop, .cdk-overlay-backdrop').last().click({ position: { x: 5, y: 5 }, timeout: 1500 }).catch(() => undefined);
      }
    }
    await dismissCookieBanner(this.page, false);
  }
}
