import { outboundConfig } from '../../../config/outbound.config';
import { defineCombinationSuite } from '../../../pages/flows/defineCombinationSuite';

/**
 * Operations Manager - Outbound - Own Power-SURFACE service: ONE login, the combinations one after the other, ONE logout.
 *
 * For Own Power the Create Indent "DRIVER & VEHICLE" section has NO Vehicle Number dropdown, so Vehicle is not mandatory:
 *   - the Vehicle field must not be offered, and Driver alone is allowed (no "select a vehicle" message at Next);
 *   - when a Driver is given, only the Driver validation (ULIP "Licence Validity") is run after Submit, and a
 *     "ULIP Validation Failed" popup must appear only if that check fails (its text is recorded with its colour);
 *   - View LR Details is validated (indent data + the BA / Driver / GPS given).
 *
 *   OPW-04  Driver only
 *   OPW-06  Driver + SIM Tracking
 *   OPW-08  BA + GPS Device                  (no Driver: no ULIP check)
 *   OPW-11  BA + Driver + GPS Device
 *   OPW-12  BA + Driver + SIM Tracking
 *
 * A different set for one run: COMBOS=OPW-01,OPW-10. To run all 12, remove `combos` below.
 */
defineCombinationSuite(outboundConfig, 'OB', {
  loginPerCombination: false,
  vehicleField: 'none',
  combos: ['OPW-04', 'OPW-06', 'OPW-08', 'OPW-11', 'OPW-12'],
});
