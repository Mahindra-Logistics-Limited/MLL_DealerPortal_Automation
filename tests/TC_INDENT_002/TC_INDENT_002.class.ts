import { expect } from '@playwright/test';
import { BaseTestCase } from '../../src/base/BaseTestCase';
import { IndentPage } from '../../src/pages/IndentPage';

/** Approved record: testcases/Indent_Vehicle_Assignment_Flow.xlsx > "Test Cases" > Test ID TC_INDENT_002 */
export class TC_INDENT_002 extends BaseTestCase {
  static readonly testCaseId = 'TC_INDENT_002';
  static readonly title = 'Indent cannot be created without a customer';
  static readonly approvedRecord = 'testcases/Indent_Vehicle_Assignment_Flow.xlsx#TC_INDENT_002';

  protected async execute(): Promise<void> {
    const indent = new IndentPage(this.page);

    await this.step('Step 1: Open the Create Indent form', () => indent.openCreateForm());

    await this.step('Step 2: Leave customer empty, fill pickup and drop, submit', () =>
      indent.fillAndSubmit({ customer: '', pickup: 'Pune', drop: 'Mumbai' }),
    );

    await this.step('Step 3: A "Customer is required" error is shown and no indent is created', async () => {
      await expect(indent.formError).toHaveText('Customer is required');
      await expect(this.page).toHaveURL(/\/indents$/);
    });
  }
}
