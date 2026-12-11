import { test } from '../../src/fixtures/authenticated-test';
import { TC_VEHICLE_001 } from './TC_VEHICLE_001.class';

test(`${TC_VEHICLE_001.testCaseId} ${TC_VEHICLE_001.title}`, async ({ tc }) => {
  await new TC_VEHICLE_001(tc).run();
});
