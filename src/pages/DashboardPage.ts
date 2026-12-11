import { expect, type Locator, type Page } from '@playwright/test';

export class DashboardPage {
  readonly heading: Locator;

  constructor(private readonly page: Page) {
    this.heading = page.getByTestId('dashboard-heading');
  }

  /** Used by the common login to prove we really arrived on the Dashboard. */
  async assertLoaded(): Promise<void> {
    await expect(this.page).toHaveURL(/\/dashboard/);
    await expect(this.heading).toBeVisible();
    await expect(this.heading).toHaveText(/dashboard/i);
  }
}
