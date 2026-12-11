import { test } from '../../src/fixtures/authenticated-test';
import { TC_INDENT_002 } from './TC_INDENT_002.class';

test(`${TC_INDENT_002.testCaseId} ${TC_INDENT_002.title}`, async ({ tc }) => {
  await new TC_INDENT_002(tc).run();
});
