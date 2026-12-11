import { expect } from '@playwright/test';
import { BaseTestCase, PrerequisiteError } from '../../src/base/BaseTestCase';
import { VehiclePage } from '../../src/pages/VehiclePage';

/**
 * Approved record: testcases/Indent_Vehicle_Assignment_Flow.xlsx > "Test Cases" > Test ID TC_VEHICLE_001
 * Needs an indent created by TC_INDENT_001. It does NOT trust that the indent exists: it checks the application.
 */
export class TC_VEHICLE_001 extends BaseTestCase {
  static readonly testCaseId = 'TC_VEHICLE_001';
  static readonly title = 'Assign a vehicle to a created indent';
  static readonly approvedRecord = 'testcases/Indent_Vehicle_Assignment_Flow.xlsx#TC_VEHICLE_001';

  private indentId = '';

  protected async prerequisites(): Promise<void> {
    const id = this.tc.runState.get('indentId');
    if (!id) throw new PrerequisiteError('No indentId recorded. TC_INDENT_001 must create an indent first.');

    const response = await this.page.request.get(`/api/indents/${encodeURIComponent(id)}`);
    if (!response.ok()) throw new PrerequisiteError(`Indent ${id} was not found in the application (HTTP ${response.status()}).`);
    const indent = await response.json();
    if (indent.status !== 'CREATED') throw new PrerequisiteError(`Indent ${id} is ${indent.status}, expected CREATED.`);
    this.indentId = id;
  }

  protected async execute(): Promise<void> {
    const vehicle = new VehiclePage(this.page);

    await this.step('Step 1: Open Assign Vehicle for the indent', () => vehicle.openAssignForm(this.indentId));

    await this.step('Step 2: Select vehicle MH12AB1234 and submit', () => vehicle.assign('MH12AB1234'));

    await this.step('Step 3: Indent shows the vehicle and status VEHICLE_ASSIGNED', async () => {
      await expect(vehicle.assignedVehicle).toHaveText('MH12AB1234');
      await expect(vehicle.status).toHaveText('VEHICLE_ASSIGNED');
    });
  }
}
