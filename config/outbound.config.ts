import type { ScenarioConfig } from '../pages/types/dealer.types';
import { STANDARD_INDENT_SEQUENCE } from '../utilities/sequence';

/**
 * OUTBOUND suite configuration. Independent of Inbound and MLL: change values here only for Outbound.
 * Outbound performs the same flow as Inbound (Customer login and Operations Manager login, each on its own indent).
 * Business data is the Outbound data supplied; the portal URL, menu path, screen labels and expected messages are the
 * ones of the shared Dealer Portal. If Outbound shows different text anywhere, change it here.
 */
const LANDING_URL = 'https://dealerportal.mllqa.com/Indent';

export const outboundConfig: ScenarioConfig = {
  suite: 'outbound',
  scenarioId: 'OB_V_1Shpr_1LR_1TRP_Veh1',
  title: 'Vehicle Consignment - Single Shipper - 1 LR 1 Trip - Vehicle Count 1 - Outbound',
  implementationStatus: 'IMPLEMENTED',

  indent: {
    type: 'Vehicle',
    movementType: 'Inbound',
    customer: 'AUTO SECTOR OUTBOUND(ASOB)',
    service: 'Own Power-SURFACE',
    vehicleType: 'convoy',
    vehicleCount: 1,
    consignor: 'AUTO SECTOR OUTBOUND (JRNA_ST)',
    consignee: 'DEALER_ASOB (SA011511)',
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

  expected: { indentType: 'Vehicle', indentStatus: 'Submitted', successMessage: 'Indent created successfully' },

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
