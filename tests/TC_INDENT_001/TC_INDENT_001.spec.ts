import { test } from '../../src/fixtures/authenticated-test';
import { TC_INDENT_001 } from './TC_INDENT_001.class';

test(`${TC_INDENT_001.testCaseId} ${TC_INDENT_001.title}`, async ({ tc }) => {
  await new TC_INDENT_001(tc).run();
});
