import { mllConfig } from '../../../config/mll.config';
import { MLL_AssignDriverBA } from '../../../pages/flows/AssignDriverBA';
import { defineAssignSuite } from '../../../pages/flows/defineAssignSuite';

// Create Indent (existing flow) -> logout -> assigning login -> Assign Driver & BA, for Customer and Operations Manager.
defineAssignSuite(mllConfig, (s, creator) => new MLL_AssignDriverBA(s, creator), 'MLL');
