import { outboundConfig } from '../../../config/outbound.config';
import { OB_AssignDriverBA } from '../../../pages/flows/AssignDriverBA';
import { defineAssignSuite } from '../../../pages/flows/defineAssignSuite';

// Create Indent (existing flow) -> logout -> assigning login -> Assign Driver & BA, for Customer and Operations Manager.
defineAssignSuite(outboundConfig, (s, creator) => new OB_AssignDriverBA(s, creator), 'OB');
