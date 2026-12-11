import type { ScenarioConfig } from '../pages/types/dealer.types';
import { PENDING } from '../pages/types/dealer.types';

/**
 * INBOUND suite configuration. Independent of Outbound and MLL: change values here only for Inbound.
 * Values marked PENDING were not supplied and must be confirmed in the application before the related check can run.
 */
/** Page the portal lands on after login (supplied; the same for Customer and Operations Manager). */
const LANDING_URL = 'https://dealerportal.mllqa.com/Indent';

export const inboundConfig: ScenarioConfig = {
  suite: 'inbound',
  scenarioId: 'IB_V_1Shpr_1LR_1TRP_Veh1',
  title:
    'Vehicle Consignment - Single Shipper - 1 LR 1 Trip - Vehicle Count 1 - With OTM - Without Return - Without BA, Driver and Vehicle - Default Weight - No DO and INV - Happy Flow',
  implementationStatus: 'IMPLEMENTED',

  indent: {
    type: 'Vehicle',
    movementType: 'Inbound',
    customer: 'AS NASIK PLANT (A003)',
    service: 'FTL-Normal',
    vehicleType: 'Pickup_1.2MT_6FT',
    vehicleCount: 1,
    consignor: 'AS NASIK PLANT (A003)',
    consignee: 'AS ZAHEERABAD PLANT (A005)',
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

  expected: {
    indentType: 'Vehicle',
    indentStatus: 'Submitted',
    successMessage: 'Trip Created Successfully',
  },

  schedule: {
    timezone: process.env.APP_TIMEZONE || 'Asia/Kolkata',
    pickupLeadMinutes: 7, // application minimum is 5; the extra minutes cover the time taken to fill the form
    previewTimeOffsetMinutes: 0, // set if the preview is known to show a shifted time
  },

  /** For now the Indent Preview is not compared; set to false (or remove) to validate it before Submit again. */
  skipPreviewComparison: true,

  /** Business flow. Reorder or remove steps here; the engine checks that every step's prerequisites come first. */
  sequence: [
    'customerLogin',
    'createIndent',
    'validatePreview',
    'submitIndent',
    'validateNotification',
    'searchIndent',
    'validateIndentTable',
    'openViewLrDetails',
    'validateLrDetails',
  ],
  // The sequence above is performed by the Customer and then, with a NEW indent of its own, by the Operations Manager
  // (see the spec). There is no Operations login.

  roles: {
    customer: {
      menuPath: ['Indent', 'Create Indent'], // from the scenario description; the search screen is reached after Submit
      postLoginMarker: 'Indent',
      landingUrl: LANDING_URL,
    },
    // Same navigation and post-login menu as the Customer for all roles; only the list path is still to be supplied.
    // Operations Manager performs the same flow as the Customer, so it opens the same Create Indent screen.
    operationsManager: { menuPath: ['Indent', 'Create Indent'], postLoginMarker: 'Indent', landingUrl: LANDING_URL },
  },

  labels: {
    preview: {
      indentId: 'Indent ID',
      type: 'Type',
      movementType: 'Movement Type',
      referenceNumber: 'Reference Number',
      customer: 'Customer',
      service: 'Service',
      vehicleType: 'Vehicle Type',
      vehicleCount: 'Vehicle Count',
      returnable: 'Returnable',
      dedicated: 'Dedicated',
      consignor: 'Consignor',
      consignee: 'Consignee',
      pickupDate: 'Pickup Date',
      pickupTime: 'Pickup Time',
    },
    table: {
      indentId: 'Indent ID',
      indentType: 'Indent Type',
      createdDate: 'Created Date',
      indentStatus: 'Indent Status',
    },
    // Labels on the View LR Details screen: assumed equal to the preview labels until inspected.
    // Inspected on the real LR Details page: "Type:", and one combined "Pickup Date: 30-Oct-2026, 03:25 PM" line for date AND time.
    lr: {
      indentId: 'Indent ID',
      type: 'Type',
      movementType: 'Movement Type',
      referenceNumber: 'Reference Number',
      customer: 'Customer',
      service: 'Service',
      vehicleType: 'Vehicle Type',
      vehicleCount: 'Vehicle Count',
      returnable: 'Returnable',
      dedicated: 'Dedicated',
      consignor: 'Consignor',
      consignee: 'Consignee',
      pickupDate: 'Pickup Date',
      pickupTime: 'Pickup Date', // same line as the date on this screen
    },
  },

  /**
   * Conditions from the scenario name that are checked through a field on the LR details screen.
   * Fill label/expected after inspecting the real screen; until then each is reported NOT_CONFIGURED
   * (a visible warning in the log and report, never a silent pass).
   */
  lrDetails: {
    conditions: [
      { name: 'With OTM', label: PENDING, expected: PENDING },
      { name: 'Default Weight', label: PENDING, expected: PENDING },
      { name: 'BA not assigned', label: PENDING, expected: PENDING },
      { name: 'Driver not assigned', label: PENDING, expected: PENDING },
      { name: 'Vehicle not assigned', label: PENDING, expected: PENDING },
      { name: 'No Delivery Order', label: PENDING, expected: PENDING },
      { name: 'No Invoice', label: PENDING, expected: PENDING },
    ],
  },
};
