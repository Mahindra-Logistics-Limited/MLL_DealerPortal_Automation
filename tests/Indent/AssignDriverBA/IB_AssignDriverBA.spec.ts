import { inboundConfig } from '../../../config/inbound.config';
import { IB_AssignDriverBA } from '../../../pages/flows/AssignDriverBA';
import { defineAssignSuite } from '../../../pages/flows/defineAssignSuite';

// Create Indent (existing flow) -> logout -> assigning login -> Assign Driver & BA, for Customer and Operations Manager.
defineAssignSuite(inboundConfig, (s, creator) => new IB_AssignDriverBA(s, creator), 'IB');
