import type { GpsChoice } from '../CreateIndentAssignmentSection';

/**
 * Combinations of the optional "DRIVER & VEHICLE" fields of Create Indent: BA, Driver, GPS (device or SIM tracking) and Vehicle.
 * None of them is mandatory, but the portal refuses Driver without Vehicle and Vehicle without Driver.
 */
export interface Combo {
  no: number;
  id: string;
  ba: boolean;
  driver: boolean;
  gps: GpsChoice;
  vehicle: boolean;
  /**
   * 'dropdown': Create Indent has the Vehicle dropdown, and Driver and Vehicle must go together.
   * 'none': no Vehicle field at all (Outbound, Own Power-SURFACE service) - Driver alone is allowed and only the Driver
   *         (Licence Validity) ULIP check is run.
   */
  vehicleField: VehicleField;
}

export type VehicleField = 'dropdown' | 'none';

export const GPS_LABEL: Record<GpsChoice, string> = { none: 'Not given', gps: 'GPS Device', sim: 'SIM Tracking' };

/**
 * 'dropdown': 2 x 2 x 3 x 2 = 24 combinations CMB-01 ... CMB-24.
 * 'none' (no Vehicle field, Own Power): 2 x 2 x 3 = 12 combinations OPW-01 ... OPW-12.
 */
export function buildCombos(vehicleField: VehicleField = 'dropdown'): Combo[] {
  const out: Combo[] = [];
  const prefix = vehicleField === 'none' ? 'OPW' : 'CMB';
  for (const ba of [false, true]) {
    for (const driver of [false, true]) {
      for (const gps of ['none', 'gps', 'sim'] as GpsChoice[]) {
        for (const vehicle of vehicleField === 'none' ? [false] : [false, true]) {
          const no = out.length + 1;
          out.push({ no, id: `${prefix}-${String(no).padStart(2, '0')}`, ba, driver, gps, vehicle, vehicleField });
        }
      }
    }
  }
  return out;
}

/** ULIP checks are run after Submit only when a Driver is given together with a Vehicle (or there is no Vehicle field at all). */
export function ulipExpected(c: Combo): boolean {
  return c.driver && (c.vehicle || c.vehicleField === 'none');
}

/** "BA + Driver + SIM Tracking + Vehicle", or "Nothing given". */
export function describeCombo(c: Combo): string {
  const parts = [c.ba ? 'BA' : '', c.driver ? 'Driver' : '', c.gps !== 'none' ? GPS_LABEL[c.gps] : '', c.vehicle ? 'Vehicle' : ''].filter(Boolean);
  return parts.length ? parts.join(' + ') : c.vehicleField === 'none' ? 'Nothing given (BA, Driver, GPS left empty)' : 'Nothing given (all four left empty)';
}

export interface Expectation {
  /** true: the portal must stop at Next with a validation message and no indent is created. */
  blocked: boolean;
  message?: RegExp;
  messageText?: string;
  /** Whether the "View Assigned Driver / Vehicle / BA / GPS Details" icon must be shown in View LR Details. */
  icon: 'shown' | 'not shown';
  summary: string;
}

/**
 * Expected behaviour:
 *  - only one of Driver / Vehicle -> blocked at Next ("Please select a driver for the vehicle or remove the vehicle" and vice versa);
 *  - BA, Driver, GPS (device or SIM) and Vehicle all given -> the indent is created and the view icon IS shown with every value given
 *    (BA, Driver, Vehicle No and the GPS device; SIM Tracking shows no device) - confirmed on the portal 2026-12-02;
 *  - nothing given -> the indent is created, nothing is assigned, so there is nothing to view (icon not shown);
 *  - anything in between -> the indent is created and the icon IS shown with the values that were given (to be confirmed on the portal).
 */
export function expectationFor(c: Combo): Expectation {
  if (c.vehicleField === 'none') {
    // No Vehicle field (Own Power): nothing is mandatory, Driver alone is allowed.
    const any = c.ba || c.driver || c.gps !== 'none';
    return any
      ? { blocked: false, icon: 'shown', summary: `Indent created (no Vehicle field); the view icon IS shown in View LR Details with the details given${c.driver ? '; only the Driver (Licence Validity) ULIP check is run' : ''}` }
      : { blocked: false, icon: 'not shown', summary: 'Indent created; nothing was given, so there is nothing to view (no icon)' };
  }
  if (c.vehicle && !c.driver) {
    return { blocked: true, message: /please select a driver for the vehicle or remove the vehicle/i, messageText: 'Please select a driver for the vehicle or remove the vehicle', icon: 'not shown', summary: 'Blocked at Next: portal asks for a Driver (or to remove the Vehicle); no indent is created' };
  }
  if (c.driver && !c.vehicle) {
    return { blocked: true, message: /please select a vehicle for the driver or remove the driver/i, messageText: 'Please select a vehicle for the driver or remove the driver', icon: 'not shown', summary: 'Blocked at Next: portal asks for a Vehicle (or to remove the Driver); no indent is created' };
  }
  const all = c.ba && c.driver && c.vehicle && c.gps !== 'none';
  const any = c.ba || c.driver || c.vehicle || c.gps !== 'none';
  if (all) return { blocked: false, icon: 'shown', summary: 'Indent created; the view icon IS shown in View LR Details with the BA, Driver, Vehicle and GPS that were given' };
  if (!any) return { blocked: false, icon: 'not shown', summary: 'Indent created; nothing was given, so there is nothing to view (no icon)' };
  return { blocked: false, icon: 'shown', summary: 'Indent created; the view icon IS shown in View LR Details with the values that were given' };
}

export interface ComboResult {
  combo: Combo;
  status: 'PASS' | 'FAIL';
  expected: string;
  actual: string;
  issues: string[];
  startedAt: string;
  durationSec: number;
  // what was selected on the Create Indent form (read back from the screen)
  selected: { ba: string; driver: string; gps: string; vehicle: string };
  validationMessage: string;
  indentId: string;
  lrNumber: string;
  tripNumber: string;
  iconExpected: string;
  iconActual: string;
  /** What the icon shows when it is displayed. */
  iconDetails: { ba: string; vehicle: string; driver: string; gps: string };
  rowActions: string;
  /** One-line summary of the ULIP outcome after Submit. */
  checklist: string;
  /** ULIP details: what the server ran, and the text + colour of every line of the popup (when one was shown). */
  ulip: UlipRecord;
  evidence: string;
}

/** One line of text in the ULIP popup and its colour on screen. */
export interface UlipPopupLine {
  text: string;
  /** Green / Red / Other - taken from the text colour, or from the icon next to it when the text itself is neither. */
  colour: string;
  textRgb: string;
  iconRgb: string;
}

export interface UlipRecord {
  expected: boolean;
  /** The checks the server ran (createTrip response), with their result. */
  serverChecks: { title: string; isValid: boolean; subTitle?: string }[];
  popupShown: boolean;
  /** "ULIP Validation Failed", "ULIP Validation Passed", ... */
  headline: string;
  lines: UlipPopupLine[];
  /** Screenshot of the ULIP popup itself (data URI), when one was shown. */
  image?: string;
}

export const emptyUlip = (expected = false): UlipRecord => ({ expected, serverChecks: [], popupShown: false, headline: '', lines: [] });
