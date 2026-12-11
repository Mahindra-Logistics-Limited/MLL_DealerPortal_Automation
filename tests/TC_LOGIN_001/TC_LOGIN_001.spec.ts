import { test } from '../../src/fixtures/authenticated-test';
import { TC_LOGIN_001 } from './TC_LOGIN_001.class';

// The title must start with the Test Case ID; the runner and the fixture use it.
test(`${TC_LOGIN_001.testCaseId} ${TC_LOGIN_001.title}`, async ({ tc }) => {
  await new TC_LOGIN_001(tc).run();
});
