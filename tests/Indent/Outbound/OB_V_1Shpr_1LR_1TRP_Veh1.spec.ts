import { outboundConfig } from '../../../config/outbound.config';
import { defineIndentSuite } from '../../../pages/flows/defineIndentSuite';

/**
 * Same two test cases as Inbound (Customer login, Operations Manager login). They are reported as SKIPPED
 * (PENDING TEST DATA) until config/outbound.config.ts is filled in and implementationStatus is set to 'IMPLEMENTED'.
 */
defineIndentSuite(outboundConfig);
