import { expect } from '@playwright/test';
import { BaseTestCase } from '../../src/base/BaseTestCase';
import { DashboardPage } from '../../src/pages/DashboardPage';

/**
 * Approved record: testcases/Indent_Vehicle_Assignment_Flow.xlsx > "Test Cases" > Test ID TC_LOGIN_001
 * The common login already ran before execute() starts, so this case proves what it left behind.
 */
export class TC_LOGIN_001 extends BaseTestCase {
  static readonly testCaseId = 'TC_LOGIN_001';
  static readonly title = 'Valid user can log in and see the Dashboard';
  static readonly approvedRecord = 'testcases/Indent_Vehicle_Assignment_Flow.xlsx#TC_LOGIN_001';

  protected async execute(): Promise<void> {
    await this.step('Step 1: Dashboard is displayed after the common login', async () => {
      await new DashboardPage(this.page).assertLoaded();
    });
    await this.step('Step 2: Dashboard offers the Create Indent link', async () => {
      await expect(this.page.getByRole('link', { name: 'Create Indent' })).toBeVisible();
    });
  }
}
