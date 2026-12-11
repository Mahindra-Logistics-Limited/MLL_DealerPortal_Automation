import { test } from '../../../fixtures/auth.fixture';
import { inboundConfig } from '../../../config/inbound.config';
import { mllConfig } from '../../../config/mll.config';
import { outboundConfig } from '../../../config/outbound.config';
import { IB_AssignDriverBA, MLL_AssignDriverBA, OB_AssignDriverBA } from '../../../pages/flows/AssignDriverBA';
import { defineAssignSuite } from '../../../pages/flows/defineAssignSuite';

/**
 * Test case #I2670-CreateIndent_AssignDriverVehcileBAGPS
 * Create Indent -> logout -> assigning login -> Assign Driver, Vehicle, BA and GPS/SIM -> Submit Assignment -> ULIP checks ->
 * hover details -> Dispatch (until "Dispatched") -> logout.
 * Covers Inbound (IB), MLL and Outbound (OB), each for a Customer-created and an Operations Manager-created indent.
 * BA, driver, vehicle and GPS/SIM values come from config/assignment.config.ts.
 */
const TEST_CASE = '#I2670-CreateIndent_AssignDriverVehcileBAGPS';

test.describe('IB', () => defineAssignSuite(inboundConfig, (s, creator) => new IB_AssignDriverBA(s, creator), 'IB', TEST_CASE));
test.describe('MLL', () => defineAssignSuite(mllConfig, (s, creator) => new MLL_AssignDriverBA(s, creator), 'MLL', TEST_CASE));
test.describe('OB', () => defineAssignSuite(outboundConfig, (s, creator) => new OB_AssignDriverBA(s, creator), 'OB', TEST_CASE));
