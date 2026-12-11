import { inboundConfig } from '../../../config/inbound.config';
import { defineCombinationSuite } from '../../../pages/flows/defineCombinationSuite';

/**
 * Operations Manager - Inbound: ONE login, the major BA / Driver / GPS / Vehicle combinations one after the other, ONE logout.
 * Same combinations and rule as MLL_OM_AssignmentCombinations.spec.ts (Driver and Vehicle together or neither; BA and GPS optional).
 *
 * Indent is created (View LR Details validated): CMB-01, CMB-22, CMB-24, CMB-08, CMB-15
 * Refused at Next (red message checked):          CMB-07 (Driver only), CMB-02 (Vehicle only)
 *
 * A different set for one run: COMBOS=CMB-01,CMB-13. To run all 24, remove `combos` below.
 */
defineCombinationSuite(inboundConfig, 'Inbound', {
  loginPerCombination: false,
  combos: ['CMB-01', 'CMB-22', 'CMB-24', 'CMB-08', 'CMB-15', 'CMB-07', 'CMB-02'],
});
