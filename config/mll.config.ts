import type { ScenarioConfig } from '../pages/types/dealer.types';
import { STANDARD_INDENT_SEQUENCE } from '../utilities/sequence';

/**
 * MLL suite configuration. Independent of Inbound and Outbound: change values here only for MLL.
 * MLL performs the same flow as Inbound (Customer login and Operations Manager login, each on its own indent).
 * Business data is the MLL data supplied; the portal URL, menu path, screen labels and expected messages are the
 * ones of the shared Dealer Portal. If MLL shows different text anywhere, change it here.
 */
const LANDING_URL = 'https://dealerportal.mllqa.com/Indent';

export const mllConfig: ScenarioConfig = {
  suite: 'mll',
  scenarioId: 'MLL_V_1Shpr_1LR_1TRP_Veh1',
  title: 'Vehicle Consignment - Single Shipper - 1 LR 1 Trip - Vehicle Count 1 - MLL',
  implementationStatus: 'IMPLEMENTED',

  indent: {
    type: 'Vehicle',
    movementType: 'Inbound',
    customer: 'PFIZER LTD (PFIZER LTD)',
    service: 'FTL-Normal',
    vehicleType: 'Container 2.5 MT/3MT 14 FTS',
    vehicleCount: 1,
    consignor: 'PFIZER LTD (IN56)',
    consignee: 'PFIZER LTD (IN67)',
    returnable: false,
    dedicated: false,
    withOTM: true,
    assignBA: false,
    assignDriver: false,
    assignVehicle: false,
    defaultWeight: true,
    deliveryOrderRequired: false,
    invoiceRequired: false,
  },

  expected: { indentType: 'Vehicle', indentStatus: 'Submitted', successMessage: 'Trip Created Successfully' },

  schedule: {
    timezone: process.env.APP_TIMEZONE || 'Asia/Kolkata',
    pickupLeadMinutes: 7,
    previewTimeOffsetMinutes: 0,
  },

  /** For now the Indent Preview is not compared (same as Inbound); set to false to validate it before Submit. */
  skipPreviewComparison: true,

  sequence: [...STANDARD_INDENT_SEQUENCE],

  roles: {
    customer: { menuPath: ['Indent', 'Create Indent'], postLoginMarker: 'Indent', landingUrl: LANDING_URL },
    operationsManager: { menuPath: ['Indent', 'Create Indent'], postLoginMarker: 'Indent', landingUrl: LANDING_URL },
  },

  labels: {
    preview: {
      indentId: 'Indent ID', type: 'Type', movementType: 'Movement Type', referenceNumber: 'Reference Number', customer: 'Customer',
      service: 'Service', vehicleType: 'Vehicle Type', vehicleCount: 'Vehicle Count', returnable: 'Returnable', dedicated: 'Dedicated',
      consignor: 'Consignor', consignee: 'Consignee', pickupDate: 'Pickup Date', pickupTime: 'Pickup Time',
    },
    table: { indentId: 'Indent ID', indentType: 'Indent Type', createdDate: 'Created Date', indentStatus: 'Indent Status' },
    lr: {
      indentId: 'Indent ID', type: 'Type', movementType: 'Movement Type', referenceNumber: 'Reference Number', customer: 'Customer',
      service: 'Service', vehicleType: 'Vehicle Type', vehicleCount: 'Vehicle Count', returnable: 'Returnable', dedicated: 'Dedicated',
      consignor: 'Consignor', consignee: 'Consignee', pickupDate: 'Pickup Date', pickupTime: 'Pickup Date', // date and time share one line on this screen
    },
  },

  lrDetails: { conditions: [] },
};
