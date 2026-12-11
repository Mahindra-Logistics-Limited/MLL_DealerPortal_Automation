import { inboundConfig } from '../../../config/inbound.config';
import { defineIndentSuite } from '../../../pages/flows/defineIndentSuite';

// Two test cases: Customer login and Operations Manager login. Each performs inboundConfig.sequence on its own indent.
defineIndentSuite(inboundConfig);
