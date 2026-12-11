import { expect } from '@playwright/test';
import { BaseTestCase } from '../../src/base/BaseTestCase';
import { IndentPage } from '../../src/pages/IndentPage';

/** Approved record: testcases/Indent_Vehicle_Assignment_Flow.xlsx > "Test Cases" > Test ID TC_INDENT_001 */
export class TC_INDENT_001 extends BaseTestCase {
  static readonly testCaseId = 'TC_INDENT_001';
  static readonly title = 'Create an indent with valid details';
  static readonly approvedRecord = 'testcases/Indent_Vehicle_Assignment_Flow.xlsx#TC_INDENT_001';

  protected async execute(): Promise<void> {
    const indent = new IndentPage(this.page);

    await this.step('Step 1: Open the Create Indent form', () => indent.openCreateForm());

    await this.step('Step 2: Enter customer, pickup and drop and submit', () =>
      indent.fillAndSubmit({ customer: 'Acme Traders', pickup: 'Pune', drop: 'Mumbai' }),
    );

    await this.step('Step 3: Indent is created with status CREATED', async () => {
      const indentId = await indent.readCreatedIndentId();
      expect(indentId).toMatch(/^IND-\d+$/);
      await expect(indent.status).toHaveText('CREATED');
      // Hand the indent number to later flows (they will still verify it exists).
      this.tc.runState.set('indentId', indentId);
    });
  }
}
