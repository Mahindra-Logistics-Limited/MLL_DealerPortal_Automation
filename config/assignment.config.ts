import type { Suite } from './env';
import type { Role, RoleNavigation, SessionRole } from '../pages/types/dealer.types';

/**
 * Assign Driver & BA configuration, per company. Change BA, driver, vehicle, GPS/SIM and GPS device HERE only;
 * no automation class contains any of these values. Credentials are NOT here (see .env / .env.example).
 */
export interface AssignmentSettings {
  company: string;
  suite: Suite;
  container: string;
  direction: 'Inbound' | 'Outbound';
  /** code may be '' when the portal lists the BA by name only. */
  ba: { name: string; code: string };
  driver: { name: string; mobile: string };
  vehicle: string;
  /** Used when the Vehicle field is a free-text box instead of a dropdown: prefix + random digits is typed. */
  vehicleTextPrefix: string;
  /** GPS = a GPS device must be selected; SIM = no device is selected. */
  gps: { deviceType: 'GPS' | 'SIM'; deviceName: string };
  /** Which login performs the assignment for an indent created by each role. Roles are never interchanged. */
  assignedBy: Record<Role, SessionRole>;
  /** Where each assigning role lands / how it reaches the Indent list. menuPath [] = the landing page already is the Indent list. */
  navigation: Partial<Record<SessionRole, RoleNavigation>>;
  /** Captions of the Assign Driver & BA popup. Change if the portal words them differently. */
  labels: { assignButton: RegExp; selectBA: string; selectDriver: string; selectGpsDevice: string; selectVehicle: string; submit: RegExp; dispatchButton: RegExp };
}

const LANDING_URL = 'https://dealerportal.mllqa.com/Indent';
const landing: RoleNavigation = { menuPath: [], postLoginMarker: 'Indent', landingUrl: LANDING_URL };

const LABELS: AssignmentSettings['labels'] = {
  assignButton: /assign\s*driver\s*(&|and)?\s*ba/i,
  selectBA: 'Select BA',
  selectDriver: 'Select Driver',
  selectGpsDevice: 'Select GPS Device',
  selectVehicle: 'Select Vehicle',
  submit: /submit\s*assignment|^\s*submit\s*$/i,
  dispatchButton: /dispatch/i,
};

const COMMON = {
  driver: { name: 'naveen1990', mobile: '919000000009' },
  vehicle: 'RJ14GQ5228',
  vehicleTextPrefix: 'TC',
  // GPS_TYPE=SIM in the environment switches every company to SIM for a run; otherwise change deviceType here, per company if needed.
  gps: { deviceType: (process.env.GPS_TYPE?.toUpperCase() === 'SIM' ? 'SIM' : 'GPS') as 'GPS' | 'SIM', deviceName: 'MMI26169' },
  labels: LABELS,
};

export const assignmentConfig: Record<Suite, AssignmentSettings> = {
  inbound: {
    ...COMMON,
    company: 'IB',
    ba: { name: 'SHRI BALAJI ROADWAYS', code: '100001745' },
    suite: 'inbound',
    container: 'Inbound',
    direction: 'Inbound',
    // Customer-created AND Operations Manager-created indents are both assigned by the Operations Manager login.
    assignedBy: { customer: 'operationsManager', operationsManager: 'operationsManager' },
    navigation: { operationsManager: landing },
  },
  mll: {
    ...COMMON,
    company: 'MLL',
    ba: { name: 'DURGA LOGISTICS', code: '100008226' },
    suite: 'mll',
    container: 'MLL',
    direction: 'Inbound',
    assignedBy: { customer: 'operationsManager', operationsManager: 'operationsManager' },
    navigation: { operationsManager: landing },
  },
  outbound: {
    ...COMMON,
    company: 'OB',
    ba: { name: 'SIMHADRI LOGISTICS', code: '' },
    suite: 'outbound',
    container: 'Outbound',
    direction: 'Outbound',
    // Outbound: Customer-created indents are assigned by the Operations Manager; Operations Manager-created ones are assigned by the Operations Manager too (no Dealer login).
    assignedBy: { customer: 'operationsManager', operationsManager: 'operationsManager' },
    navigation: { operationsManager: landing },
  },
};

/** Own Power-SURFACE (free-text vehicle number): the portal shows only this one ULIP check. */
export const OWN_POWER_ULIP_CHECKS = ['Licence Validity'] as const;
export const OWN_POWER_SERVICE = 'Own Power-SURFACE';

/** The 12 ULIP checks, in the order the portal lists them. */
export const ULIP_CHECKS = [
  'RC PUCC',
  'RC PUCC Number',
  'RC Permit',
  'Registration Certificate Date',
  'Registration Certificate',
  'Registration Certificate Tax',
  'Registration Certificate Policy Number',
  'Registration Certificate Insurance',
  'Registration Certificate RC Active',
  'Road Tax',
  'Insurance Validity',
  'Licence Validity',
] as const;
