/** Marks a business value that has not been supplied yet. Never replace it with a guess. */
export const PENDING = '__PENDING_REQUIREMENT__' as const;
export type Pending = typeof PENDING;
export type Configurable<T> = T | Pending;

export type Role = 'customer' | 'operationsManager';
/** Roles that only perform Assign Driver & BA (they never create indents): Operations (Inbound / MLL) and Dealer (Outbound). */
export type AssignRole = 'operations' | 'dealer';
/** I2679 SOW: the Business Associate login that creates SOW requests. */
/** ba / ba2 = the SOW BAs; the others = Admin and IT OPS logins of the SOW menu access test (TC25+). */
export type SowRole = 'ba' | 'ba2' | 'adminOB' | 'adminMLL' | 'itopsOB' | 'itopsMLL' | 'itopsIB';
/** Any role that can own a browser session. */
export type SessionRole = Role | AssignRole | SowRole;

/** Every business step the sequence can contain. The order is set in each suite's config. */
export type StepName =
  | 'customerLogin'
  | 'createIndent'
  | 'validatePreview'
  | 'submitIndent'
  | 'validateNotification'
  | 'searchIndent'
  | 'validateIndentTable'
  | 'openViewLrDetails'
  | 'validateLrDetails'
  | 'verifyAsOperationsManager';

export interface IndentSettings {
  type: Configurable<string>;
  movementType: Configurable<string>;
  customer: Configurable<string>;
  service: Configurable<string>;
  vehicleType: Configurable<string>;
  vehicleCount: Configurable<number>;
  consignor: Configurable<string>;
  consignee: Configurable<string>;
  returnable: boolean;
  dedicated: boolean;
  withOTM: boolean;
  assignBA: boolean;
  assignDriver: boolean;
  assignVehicle: boolean;
  defaultWeight: boolean;
  deliveryOrderRequired: boolean;
  invoiceRequired: boolean;
}

/** Where a role goes to reach the indent list. Names must be the real menu captions. */
export interface RoleNavigation {
  /** Menu captions to click in order, e.g. ['Indent', 'Indent List']. PENDING = not yet supplied. */
  menuPath: Configurable<string[]>;
  /** Text that proves the portal loaded after login for this role. PENDING = not yet supplied. */
  postLoginMarker: Configurable<string>;
  /** Full URL the portal lands on after login (query string and trailing slash ignored). When set, login is accepted only on exactly this URL. */
  landingUrl?: string;
}

/** A business condition (OTM, BA, Driver ...) that is checked through a field on the LR details screen. */
export interface BusinessCondition {
  name: string;
  /** Caption of the field on the screen. PENDING until inspected in the real application. */
  label: Configurable<string>;
  expected: Configurable<string>;
}

export interface ScenarioConfig {
  suite: 'inbound' | 'outbound' | 'mll';
  /** Short ID = spec file name, e.g. IB_V_1Shpr_1LR_1TRP_Veh1 */
  scenarioId: string;
  /** Full business scenario description: used as the Playwright test title. */
  title: string;
  /** Statement of what is still missing, shown when the suite is skipped. */
  implementationStatus: 'IMPLEMENTED' | 'PENDING_REQUIREMENTS';
  indent: IndentSettings;
  expected: {
    indentType: Configurable<string>;
    indentStatus: Configurable<string>;
    successMessage: Configurable<string>;
  };
  schedule: {
    /** IANA timezone of the APPLICATION (not of this computer). */
    timezone: string;
    /** Pickup time = now + this many minutes, rounded up to the next full minute. Application minimum is 5. */
    pickupLeadMinutes: number;
    /** Minutes the preview screen is known to add to the entered pickup time (0 = shown as entered). */
    previewTimeOffsetMinutes: number;
  };
  /**
   * true = the Indent Preview is NOT compared with the entered data: only the Indent ID is read (needed by the later
   * steps) and the flow goes straight on to Submit. The skipped comparison is logged as a warning, never as a pass.
   */
  skipPreviewComparison?: boolean;
  /** Execution order of business steps. Edit to run a different order. */
  sequence: StepName[];
  roles: Record<Role, RoleNavigation>;
  /** Captions shown on screens. Change here if the application uses different wording. */
  labels: {
    preview: Record<PreviewField, string>;
    table: Record<TableColumn, string>;
    lr: Record<LrField, string>;
  };
  lrDetails: { conditions: BusinessCondition[] };
}

export type PreviewField =
  | 'indentId'
  | 'type'
  | 'movementType'
  | 'referenceNumber'
  | 'customer'
  | 'service'
  | 'vehicleType'
  | 'vehicleCount'
  | 'returnable'
  | 'dedicated'
  | 'consignor'
  | 'consignee'
  | 'pickupDate'
  | 'pickupTime';

export type TableColumn = 'indentId' | 'indentType' | 'createdDate' | 'indentStatus';
export type LrField = PreviewField;

/** Everything generated or captured during one run of one scenario. Test-scoped, never global. */
export interface ScenarioData {
  scenarioId: string;
  referenceNumber: string;
  indentId?: string;
  /** Captured from the LR table of the LR Details screen (first LR). */
  lrNumber?: string;
  tripNumber?: string;
  type: string;
  movementType: string;
  customer: string;
  service: string;
  vehicleType: string;
  vehicleCount: number;
  consignor: string;
  consignee: string;
  returnable: boolean;
  dedicated: boolean;
  /** One Time Movement checkbox ("With OTM") */
  withOTM: boolean;
  timezone: string;
  /** dd/MM/yyyy as typed into the form */
  pickupDate?: string;
  /** h:mm A as typed into the form */
  pickupTime?: string;
  pickupIsoDate?: string;
  pickupTime24?: string;
  /** yyyy-MM-dd of "today" in the application timezone, taken when the indent was saved */
  createdIsoDate?: string;
}

export type ValidationStatus = 'PASS' | 'FAIL' | 'NOT_DISPLAYED' | 'NOT_CONFIGURED';

export interface ValidationResult {
  role: SessionRole | 'n/a';
  area: string;
  field: string;
  expected: string;
  actual: string;
  status: ValidationStatus;
  note?: string;
}
