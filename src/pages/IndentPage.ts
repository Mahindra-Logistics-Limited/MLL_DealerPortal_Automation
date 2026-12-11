import { expect, type Locator, type Page } from '@playwright/test';

export interface IndentDetails {
  customer: string;
  pickup: string;
  drop: string;
}

export class IndentPage {
  readonly customer: Locator;
  readonly pickup: Locator;
  readonly drop: Locator;
  readonly submit: Locator;
  readonly formError: Locator;
  readonly indentId: Locator;
  readonly status: Locator;

  constructor(private readonly page: Page) {
    this.customer = page.getByTestId('indent-customer');
    this.pickup = page.getByTestId('indent-pickup');
    this.drop = page.getByTestId('indent-drop');
    this.submit = page.getByTestId('indent-submit');
    this.formError = page.getByTestId('form-error');
    this.indentId = page.getByTestId('indent-id');
    this.status = page.getByTestId('indent-status');
  }

  async openCreateForm(): Promise<void> {
    await this.page.goto('/indents/new');
    await expect(this.customer).toBeVisible();
  }

  async fillAndSubmit(d: IndentDetails): Promise<void> {
    await this.customer.fill(d.customer);
    await this.pickup.fill(d.pickup);
    await this.drop.fill(d.drop);
    await this.submit.click();
  }

  /** Reads the number of the indent shown on the details page after a successful create. */
  async readCreatedIndentId(): Promise<string> {
    await expect(this.indentId).toBeVisible();
    return (await this.indentId.innerText()).trim();
  }
}
