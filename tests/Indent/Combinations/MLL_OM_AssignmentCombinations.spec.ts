import { mllConfig } from '../../../config/mll.config';
import { defineCombinationSuite } from '../../../pages/flows/defineCombinationSuite';

/**
 * Operations Manager - MLL: ONE login, the major BA / Driver / GPS / Vehicle combinations one after the other, ONE logout.
 *   Login -> Create Indent with combination 1 -> View LR Details: validate the indent data and the BA / Driver / Vehicle / GPS given
 *         -> Create Indent with combination 2 -> ... -> Logout
 *
 * Rule (Create Indent, at Next):
 *   - Driver and Vehicle go together: both given or both left empty -> the indent can be created.
 *   - Vehicle without Driver -> refused at Next: "Please select a driver for the vehicle or remove the vehicle".
 *   - Driver without Vehicle -> refused at Next: "Please select a vehicle for the driver or remove the driver".
 *   - BA and GPS (GPS device or SIM tracking) are optional in every case.
 *
 * Indent is created (View LR Details validated):
 *   CMB-22  BA + Driver + GPS Device + Vehicle     everything given
 *   CMB-24  BA + Driver + SIM Tracking + Vehicle   everything given, SIM tracking instead of a GPS device
 *   CMB-08  Driver + Vehicle                       BA and GPS left empty
 *   CMB-15  BA + GPS Device                        Driver and Vehicle both left empty
 * Refused at Next (no indent; the red message is checked):
 *   CMB-07  Driver only                            "Please select a vehicle for the driver or remove the driver"
 *   CMB-02  Vehicle only                           "Please select a driver for the vehicle or remove the vehicle"
 *
 * A different set for one run: COMBOS=CMB-01,CMB-13. To run all 24, remove `combos` below.
 */
defineCombinationSuite(mllConfig, 'MLL', {
  loginPerCombination: false,
  combos: ['CMB-01', 'CMB-22', 'CMB-24', 'CMB-08', 'CMB-15', 'CMB-07', 'CMB-02'],
});
