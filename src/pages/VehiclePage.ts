import { expect, type Locator, type Page } from '@playwright/test';

export class VehiclePage {
  readonly vehicleSelect: Locator;
  readonly submit: Locator;
  readonly assignedVehicle: Locator;
  readonly status: Locator;

  constructor(private readonly page: Page) {
    this.vehicleSelect = page.getByTestId('vehicle-select');
    this.submit = page.getByTestId('vehicle-submit');
    this.assignedVehicle = page.getByTestId('indent-vehicle');
    this.status = page.getByTestId('indent-status');
  }

  async openAssignForm(indentId: string): Promise<void> {
    await this.page.goto(`/indents/${encodeURIComponent(indentId)}/assign-vehicle`);
    await expect(this.vehicleSelect).toBeVisible();
  }

  async assign(vehicleNumber: string): Promise<void> {
    await this.vehicleSelect.selectOption(vehicleNumber);
    await this.submit.click();
  }
}
