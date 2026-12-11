import { PENDING, type Configurable, type Role, type RoleNavigation } from '../pages/types/dealer.types';

/**
 * I2679 - SOW (Scope of Work) on the Dealer Portal (web): BA creates SOW requests; Operations / Operations Manager edits,
 * approves or rejects them for their plants; BA sees the result.
 *
 * WRITTEN BEFORE THE SCREENS WERE AVAILABLE: the SOW menu is hidden in QA (backend), so every caption, column, button and
 * status text below comes from the requirement (BRD Phase 2 - SOW Management), not from the live portal.
 * When the menu is enabled, correct the texts here; the page object (pages/SowPage.ts) reads everything from this file.
 *
 * Values marked PENDING are test data that must be supplied (valid master data for the BA's plant). While any is PENDING
 * the I2679 tests are reported as SKIPPED with the list of missing values, never as passed.
 */

export interface SowFieldSpec {
  /** Caption of the field on the Create / Edit SOW form. */
  caption: string;
  /** dropdown: the portal's searchable dropdown (or a native select); text: a plain input. */
  kind: 'dropdown' | 'text';
  value: Configurable<string>;
  /** Value used when Operations / BA edits the SOW (must differ from `value`). Not set = the field is not changed in the edit tests. */
  editValue?: Configurable<string>;
  /** Not mandatory on the form: left empty when no value is supplied (and not reported as missing test data). */
  optional?: boolean;
}

export interface SowConfig {
  ticket: string;
  /** Operations login that reviews the SOWs (Operations Manager by default; must have the BA's plant assigned). */
  opsRole: Role;
  navigation: { ba: RoleNavigation; ba2: RoleNavigation; ops: RoleNavigation };
  /** Menu captions to the SOW listing (BRD section 3: Dashboard, SOW Management, Reports). */
  menuPath: string[];
  ui: {
    createButton: string;
    saveButton: string;
    submitButton: string;
    editAction: string;
    deleteAction: string;
    approveAction: string;
    rejectAction: string;
    /** Button that saves the changes AND approves, inside the Edit form (BRD 5.2). */
    saveAndApproveButton: string;
    confirmButtons: string[];
    rejectReasonCaption: string;
    rejectSubmitButton: string;
    /** Operations Manager popups and messages (QA, 2026-12-07). */
    rejectDialogTitle: string;
    rejectedToast: RegExp;
    approveDialogTitle: string;
    approveConfirmButton: RegExp;
    approvedToast: RegExp;
    updateButton: string;
    updateAndApproveButton: RegExp;
    savedToast: RegExp;
    editedApprovedStatus: RegExp;
    /** Message shown when Reject is submitted without a reason. Matched as "contains", case-insensitive. */
    rejectReasonRequiredText: string;
    statusFilter: string;
    status: { pending: string; approved: string; rejected: string; expired: string };
    columns: { sowId: string; plant: string; lane1: string; zone1: string; lane2: string; zone2: string; reportingDateTime: string; trailerType: string; trailerNumber: string; baName: string; status: string; remarks: string };
    /** Filters each login must offer (BRD 4.2 / 5.1). BA must NOT have the BA filter. */
    baFilters: string[];
    opsFilters: string[];
    baFilterCaption: string;
    /** SOW ID in the success message / listing, e.g. SOW12345. */
    sowIdPattern: RegExp;
    successText: RegExp;
  };
  /** Reporting Date and Time = now + this many minutes (must be in the future, else the SOW expires). */
  reportingLeadMinutes: number;
  /** Format the Reporting Date / Time are shown in (same widgets as Create Indent: dd/MM/yyyy and h:mm AM/PM). */
  fields: {
    plant: SowFieldSpec;
    trailerType: SowFieldSpec;
    trailerNumber: SowFieldSpec;
    /** Time Slot dropdown (4-hour slots, e.g. "8 AM - 12 PM"); from the Reporting time when SOW_TIME_SLOT is not set. */
    timeSlot: SowFieldSpec;
    driver: SowFieldSpec;
    /** GPS Device dropdown; when no value is supplied the SIM Tracking box is ticked instead. */
    gpsDevice: SowFieldSpec;
    lane1: SowFieldSpec;
    lane2: SowFieldSpec;
  };
  reportingDateCaption: string;
  reportingTimeCaption: string;
  /** Tracking checkbox ticked when no GPS Device is supplied. */
  simTrackingCheckbox: string;
  /** BA Name each BA login shows (user: varagirinaveen = Durga Logistics, naveenvaragiri = Shri Balaji Roadways). */
  baNames: { ba: string; ba2: string };
  /** Time Slot records, in order (QA). A trailer cannot have overlapping slots on one date: the next free one is tried. */
  timeSlots: string[];
  /** Portal message when the trailer already has an SOW in that slot on that date. */
  slotTakenText: RegExp;
  rejectReason: string;
  /** BRD sections 7-14 (I2679_SOW_Features.spec.ts). Captions from the BRD; correct them once the screens are visible. */
  ext: SowExtConfig;
}

export interface SowExtConfig {
  /** Status count cards on the SOW page (BRD 14). Card captions = ui.status texts. */
  countsAvailable: boolean;
  upload: {
    button: string;
    templateLink: string;
    submitButton: string;
    /** Labels of the upload summary (BRD 7.3: total, successful, failed). */
    totalLabel: string;
    successLabel: string;
    failedLabel: string;
    errorReportLink: string;
    /** Plant value that must be refused (invalid master data). */
    invalidPlant: string;
  };
  tracking: {
    /** Location / map icon on the row (title, tooltip or aria-label). */
    action: string;
    labels: string[];
    /** Message shown when current / destination location is not available (BRD 8.2). */
    unavailableText: RegExp;
  };
  reports: {
    menuPath: string[];
    downloadButton: string;
    /** Columns the downloaded report must contain (BRD 10.1). */
    columns: string[];
  };
  dashboard: {
    menuPath: string[];
    metrics: string[];
    zones: string[];
    monthFilter: string;
    /** Pending % colour thresholds (BRD 12.4): < redBelow red, < greenFrom yellow, else green. */
    redBelow: number;
    greenFrom: number;
  };
  audit: {
    action: string;
    /** Action names in the audit history (BRD 13.2). */
    created: string;
    edited: string;
    approved: string;
    rejected: string;
    expired: string;
  };
  /** Expiry test: Reporting Date and Time = now + this many minutes; then wait up to expiryWaitMinutes for Expired. */
  expiryLeadMinutes: number;
  expiryWaitMinutes: number;
}

const LANDING_URL = 'https://dealerportal.mllqa.com/Indent';
const BA_LANDING_URL = 'https://dealerportal.mllqa.com/sow/list';
/** Test data comes from .env (SOW_PLANT, SOW_LANE1, ...) so it can be supplied without changing code; PENDING until then. */
const env = (name: string): Configurable<string> => process.env[name]?.trim() || PENDING;

export const sowConfig: SowConfig = {
  ticket: 'I2679',
  opsRole: (process.env.SOW_OPS_ROLE as Role) || 'operationsManager',
  navigation: {
    // Seen on QA 2026-12-07: a BA login lands on /sow/list (menu SOW > Dashboard / SOW List / Reports).
    ba: { menuPath: ['SOW', 'SOW List'], postLoginMarker: PENDING, landingUrl: BA_LANDING_URL },
    ba2: { menuPath: ['SOW', 'SOW List'], postLoginMarker: PENDING, landingUrl: BA_LANDING_URL },
    ops: { menuPath: ['SOW', 'SOW List'], postLoginMarker: 'Indent', landingUrl: LANDING_URL },
  },
  menuPath: (process.env.SOW_MENU_PATH ?? 'SOW > SOW List').split('>').map((x) => x.trim()),
  ui: {
    createButton: 'Create SOW',
    saveButton: 'Save',
    submitButton: 'Submit',
    editAction: 'Edit',
    deleteAction: 'Delete',
    approveAction: 'Approve',
    rejectAction: 'Reject',
    saveAndApproveButton: 'Save & Approve',
    confirmButtons: ['Yes', 'Confirm', 'OK', 'Ok'],
    rejectReasonCaption: 'Rejection Reason',
    rejectSubmitButton: 'Reject SOW',
    rejectDialogTitle: 'Reject SOW',
    rejectedToast: /sow rejected successfully/i,
    approveDialogTitle: 'Approve SOW?',
    approveConfirmButton: /^\s*yes,\s*approve\s*$/i,
    approvedToast: /sow approved successfully/i,
    updateButton: 'Update',
    updateAndApproveButton: /^\s*update\s*(and|&)\s*approve\s*$/i,
    savedToast: /SOW details saved\/updated successfully/i,
    // QA 2026-12-08: the status becomes "Updated and Approved" (green) after Update and Approve.
    editedApprovedStatus: /^\s*updated\s*(and|&)\s*approved\s*$/i,
    rejectReasonRequiredText: 'reason',
    statusFilter: 'Status',
    status: { pending: 'Pending', approved: 'Approved', rejected: 'Rejected', expired: 'Expired' },
    columns: {
      sowId: 'SOW ID',
      plant: 'Plant',
      lane1: 'Lane 1',
      zone1: 'Zone 1',
      lane2: 'Lane 2',
      zone2: 'Zone 2',
      reportingDateTime: 'Reporting Date & Slot',
      trailerType: 'Trailer Type',
      trailerNumber: 'Trailer Number',
      baName: 'BA Name',
      status: 'SOW Status',
      remarks: 'Remarks',
    },
    // Listing filters seen on QA (BA): Select Plant, Select Lane, Select Status, Search By Trailer Number, date range.
    baFilters: ['Plant', 'Lane', 'Status'],
    opsFilters: ['Plant', 'Lane', 'Status'],
    baFilterCaption: 'BA',
    // SOW IDs are plain numbers on QA (87, 86, ...); in a message the number follows "SOW" / "SOW ID" (group 1).
    sowIdPattern: /\bSOW(?:\s*ID)?\s*(?:No\.?|Number)?[\s:#-]*(\d+)\b/i, // QA message: "... SOW ID:-88"
    successText: /success|created|submitted/i,
  },
  // Reporting Date = today (user rule); the Time Slot is the first one after the current time.
  reportingLeadMinutes: Number(process.env.SOW_REPORTING_LEAD_MINUTES ?? 0) || 0,
  fields: {
    // Test data: valid master data for the BA login, from .env. SOW_LANE2_EDIT should belong to ANOTHER region (BRD 6.3).
    // Create SOW form on QA (2026-12-07): Plant, Trailer Number, Trailer Type, Lane 1, Lane 2, Reporting Date, Time Slot,
    // Driver (optional), Tracking (SIM Tracking box) / GPS Device, Save.
    plant: { caption: 'Plant', kind: 'dropdown', value: env('SOW_PLANT') },
    // Filled by the portal from the trailer (QA); SOW_TRAILER_TYPE is used only when the form leaves it empty.
    trailerType: { caption: 'Trailer Type', kind: 'dropdown', value: process.env.SOW_TRAILER_TYPE?.trim() || '', optional: true },
    trailerNumber: { caption: 'Trailer Number', kind: 'dropdown', value: env('SOW_TRAILER_NUMBER') },
    timeSlot: { caption: 'Time Slot', kind: 'dropdown', value: process.env.SOW_TIME_SLOT?.trim() || '', optional: true },
    driver: { caption: 'Driver', kind: 'dropdown', value: process.env.SOW_DRIVER?.trim() || '', optional: true },
    gpsDevice: { caption: 'GPS Device', kind: 'dropdown', value: process.env.SOW_GPS_DEVICE?.trim() || '', optional: true },
    lane1: { caption: 'Lane 1', kind: 'dropdown', value: env('SOW_LANE1') },
    lane2: { caption: 'Lane 2', kind: 'dropdown', value: env('SOW_LANE2'), editValue: env('SOW_LANE2_EDIT') },
  },
  reportingDateCaption: 'Reporting Date',
  reportingTimeCaption: 'Time Slot',
  simTrackingCheckbox: 'SIM Tracking',
  baNames: { ba: process.env.SOW_BA_NAME?.trim() || 'DURGA LOGISTICS', ba2: process.env.SOW_BA2_NAME?.trim() || 'SHRI BALAJI ROADWAYS' },
  timeSlots: ['12 AM - 4 AM', '4 AM - 8 AM', '8 AM - 12 PM', '12 PM - 4 PM', '4 PM - 8 PM', '8 PM - 12 AM'],
  slotTakenText: /already has SOW.*overlapping slot/i,
  rejectReason: 'Automation I2679: rejected for test - trailer not required',
  ext: {
    countsAvailable: true,
    upload: {
      button: 'Upload SOW',
      templateLink: 'Download Template',
      submitButton: 'Upload',
      totalLabel: 'Total',
      successLabel: 'Success',
      failedLabel: 'Failed',
      errorReportLink: 'Download Error Report',
      invalidPlant: 'INVALID-PLANT-AUTOMATION',
    },
    tracking: {
      action: 'Track Vehicle',
      labels: ['Current Location', 'Destination Location', 'Live GPS Location'],
      unavailableText: /not available|unavailable|no data|no location/i,
    },
    reports: {
      menuPath: (process.env.SOW_REPORTS_MENU_PATH ?? 'SOW > Reports').split('>').map((x) => x.trim()),
      downloadButton: 'Download',
      columns: [
        'SOW ID',
        'Plant',
        'BA',
        'Lane 1',
        'Lane 2',
        'Reporting Date',
        'Vehicle/Trailer Type',
        'Status',
        'Created Date',
        'Last Modified',
        'Approved/Rejected By',
        'Approval/Rejection Date',
        'Remarks',
      ],
    },
    dashboard: {
      menuPath: (process.env.SOW_DASHBOARD_MENU_PATH ?? 'SOW > Dashboard').split('>').map((x) => x.trim()),
      metrics: ['Planned', 'Actual', 'Pending'],
      zones: ['North 1', 'North 2', 'East', 'West'],
      monthFilter: 'Month',
      redBelow: 80,
      greenFrom: 99,
    },
    audit: { action: 'Audit History', created: 'Created', edited: 'Edited', approved: 'Approved', rejected: 'Rejected', expired: 'Expired' },
    expiryLeadMinutes: Number(process.env.SOW_EXPIRY_LEAD_MINUTES) || 5,
    expiryWaitMinutes: Number(process.env.SOW_EXPIRY_WAIT_MINUTES) || 20,
  },
};

/** Test data still to be supplied (field captions), so the tests can be skipped with a clear reason. */
export function pendingSowData(c: SowConfig = sowConfig): string[] {
  const out: string[] = [];
  for (const f of Object.values(c.fields)) {
    if (f.value === PENDING && !f.optional) out.push(f.caption);
    if (f.editValue === PENDING) out.push(`${f.caption} (edit value)`);
  }
  return out;
}
