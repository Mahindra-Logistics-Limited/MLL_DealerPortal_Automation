import { requireValue } from './pending';
import { generateReferenceNumber } from './referenceNumberUtils';
import type { ScenarioConfig, ScenarioData } from '../pages/types/dealer.types';

/**
 * Builds the per-test scenario data. The Reference Number is generated here, once, and reused everywhere.
 * Fails with the exact config path if the suite still has PENDING business values.
 */
export function createScenarioData(config: ScenarioConfig, now = new Date()): ScenarioData {
  const i = config.indent;
  return {
    scenarioId: config.scenarioId,
    referenceNumber: generateReferenceNumber(now, config.schedule.timezone),
    type: requireValue(i.type, `${config.suite}.indent.type`),
    movementType: requireValue(i.movementType, `${config.suite}.indent.movementType`),
    customer: requireValue(i.customer, `${config.suite}.indent.customer`),
    service: requireValue(i.service, `${config.suite}.indent.service`),
    vehicleType: requireValue(i.vehicleType, `${config.suite}.indent.vehicleType`),
    vehicleCount: requireValue(i.vehicleCount, `${config.suite}.indent.vehicleCount`),
    consignor: requireValue(i.consignor, `${config.suite}.indent.consignor`),
    consignee: requireValue(i.consignee, `${config.suite}.indent.consignee`),
    returnable: i.returnable,
    dedicated: i.dedicated,
    withOTM: i.withOTM,
    timezone: config.schedule.timezone,
  };
}
