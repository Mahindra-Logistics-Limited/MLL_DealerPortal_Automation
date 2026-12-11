import * as fs from 'node:fs';
import type { Locator } from '@playwright/test';
import { test } from '../../fixtures/auth.fixture';
import type { ScenarioContext } from '../../fixtures/auth.fixture';
import type { Role } from '../types/dealer.types';
import { popupImage } from '../../utilities/report/ulipView';
import { assignmentConfig, OWN_POWER_SERVICE, OWN_POWER_ULIP_CHECKS, ULIP_CHECKS } from '../../config/assignment.config';
import type { Suite } from '../../config/env';
import { computePickup, todayIso } from '../../utilities/dateTimeUtils';
import { requireValue } from '../../utilities/pending';
import { createScenarioData } from '../../utilities/testDataFactory';
import { waitForLoader, waitForLoadingToFinish } from '../../utilities/ui';
import { AssignDriverBAPage } from '../AssignDriverBAPage';
import { CreateIndentAssignmentSection, type AssignmentValues } from '../CreateIndentAssignmentSection';
import { CreateIndentPage } from '../CreateIndentPage';
import { IndentPage } from '../IndentPage';
import { IndentSearchPage } from '../IndentSearchPage';
import { ViewLRDetailsPage } from '../ViewLRDetailsPage';
import { IndentFlow } from './IndentFlow';
import { GPS_LABEL, describeCombo, emptyUlip, expectationFor, ulipExpected, type Combo, type ComboResult, type UlipPopupLine } from './IndentAssignmentCombinations';

const blankIcon = { ba: '', vehicle: '', driver: '', gps: '' };

/** What the createTrip API answered after Submit (it runs the ULIP checks when Driver and Vehicle were given). */
interface CreateTripResult {
  httpStatus: number;
  status: string;
  message: string;
  tripNumber: string;
  ulip: { title: string; isValid: boolean; subTitle?: string }[];
}

/** Test data of the combinations: BA, driver, GPS device and vehicle come from config/assignment.config.ts (Inbound). */
export function combinationValues(suite: Suite = 'inbound'): AssignmentValues {
  const a = assignmentConfig[suite];
  return { baName: a.ba.name, driverName: a.driver.name, vehicle: a.vehicle, gpsDevice: a.gps.deviceName };
}

/**
 * One Customer / Inbound run for one combination: Create Indent form (with the combination) -> Next (validation) -> when allowed:
 * consignor / consignee / pickup, Save, Preview, Submit, search, View LR Details, LR + Trip, and the view-icon check.
 * Uses the existing IndentFlow steps for everything except the Create Indent form, which is done here; IndentFlow itself is not changed.
 */
export class IndentAssignmentCombinationFlow {
  private base!: IndentFlow;
  private combo!: Combo;

  private readonly s: ScenarioContext;

  /**
   * `actor` is the login that creates and checks the indents (Customer or Operations Manager). For a role other than the
   * Customer, `s.data` is that role's own scenario data (the same arrangement as IndentFlow).
   */
  constructor(
    scenario: ScenarioContext,
    private readonly values: AssignmentValues = combinationValues(scenario.config.suite),
    private readonly actor: Role = 'customer',
  ) {
    this.s =
      actor === 'customer'
        ? scenario
        : Object.create(scenario, {
            data: { get: () => scenario.dataFor(actor) },
            publishIdentifiers: { value: () => scenario.publishIdentifiers(actor) },
          });
  }

  /** Logs in as the actor. */
  async login(): Promise<void> {
    await new IndentFlow(this.s, this.actor).customerLogin();
  }

  /** Logs the actor out and closes its browser (screenshot / trace are kept when `failed`). Does nothing if not logged in. */
  async logout(failed = false): Promise<void> {
    await this.s.roles.close(this.actor, failed);
  }

  /** The result row for a combination that could not run because the login failed. */
  loginFailed(combo: Combo, error: unknown): ComboResult {
    const expectation = expectationFor(combo);
    const msg = `Login failed: ${(error as Error).message.split('\n')[0]}`;
    return {
      combo,
      status: 'FAIL',
      expected: expectation.summary,
      actual: msg,
      issues: [msg],
      startedAt: new Date().toISOString(),
      durationSec: 0,
      selected: { ba: '', driver: '', gps: '', vehicle: '' },
      validationMessage: '',
      indentId: '',
      lrNumber: '',
      tripNumber: '',
      iconExpected: expectation.blocked ? 'n/a (indent not created)' : expectation.icon,
      iconActual: 'n/a (not run)',
      iconDetails: { ...blankIcon },
      rowActions: '',
      checklist: 'n/a (not run)',
      ulip: emptyUlip(ulipExpected(combo)),
      evidence: '',
    };
  }

  /** Re-logs in only if the portal has thrown the session out (the page is back on the login screen). */
  private async ensureSession(): Promise<void> {
    let url = '';
    try {
      url = this.page.url();
    } catch {
      url = 'login';
    }
    if (/login/i.test(url) || this.page.isClosed()) {
      this.s.log.warn(this.actor, 'The session is no longer logged in - logging in again');
      await this.s.roles.close(this.actor).catch(() => undefined);
      await this.login();
    }
  }

  /** A fresh Reference Number and no Indent / LR / Trip from the previous combination. */
  private resetData(): void {
    const d = this.s.data;
    Object.assign(d, createScenarioData(this.s.config));
    d.indentId = undefined;
    d.lrNumber = undefined;
    d.tripNumber = undefined;
    d.pickupDate = undefined;
    d.pickupTime = undefined;
    d.pickupIsoDate = undefined;
    d.pickupTime24 = undefined;
    d.createdIsoDate = undefined;
  }

  /** Created on use: the actor's session only exists after the login step. */
  private get po(): AssignDriverBAPage {
    return new AssignDriverBAPage(this.page, assignmentConfig[this.s.config.suite]);
  }

  private get page() {
    return this.s.roles.get(this.actor).page;
  }

  async run(combo: Combo): Promise<ComboResult> {
    this.combo = combo;
    this.base = new IndentFlow(this.s, this.actor);
    await this.ensureSession();
    this.resetData();
    const expectation = expectationFor(combo);
    const started = Date.now();
    const result: ComboResult = {
      combo,
      status: 'FAIL',
      expected: expectation.summary,
      actual: '',
      issues: [],
      startedAt: new Date().toISOString(),
      durationSec: 0,
      selected: { ba: '', driver: '', gps: '', vehicle: '' },
      validationMessage: '',
      indentId: '',
      lrNumber: '',
      tripNumber: '',
      iconExpected: expectation.blocked ? 'n/a (indent not created)' : expectation.icon,
      iconActual: expectation.blocked ? 'n/a (indent not created)' : '',
      iconDetails: { ...blankIcon },
      rowActions: '',
      checklist: expectation.blocked ? 'n/a (indent not created)' : '',
      ulip: emptyUlip(!expectation.blocked && ulipExpected(combo)),
      evidence: '',
    };
    const fail = (msg: string) => result.issues.push(msg);
    const stepNo = (() => {
      let n = 0;
      return (title: string, body: () => Promise<void>) => test.step(`Step ${++n}: ${title}`, body);
    })();

    try {
      await stepNo(`Create Indent form - fill indent details and select: ${describeCombo(combo)}`, () => this.fillFormAndSelect(result));
      const blocked = await stepNo('Click Next', () => this.clickNext(result, expectation.blocked, expectation.message, fail)).then(() => expectation.blocked);
      if (blocked) {
        // Nothing was created: the portal must have stopped at Next.
        result.actual = result.validationMessage ? `Blocked at Next. Portal says: "${result.validationMessage}"` : 'NOT blocked (no validation message was shown)';
        return result;
      }
      await stepNo('Enter Consignor / Consignee / Pickup and Save', () => this.fillConsignmentAndSave());
      let trip: Promise<CreateTripResult | undefined> = Promise.resolve(undefined);
      await stepNo('Preview and Submit the Indent', async () => {
        await this.base.validatePreview();
        result.indentId = this.s.data.indentId ?? '';
        // createTrip runs the ULIP checks and can take ~50 s, so its response is awaited from before the Submit click.
        trip = this.watchCreateTrip();
        await this.base.submitIndent();
      });
      const withUlip = ulipExpected(combo);
      const ulipTitle = withUlip
        ? `ULIP after submission: is a "ULIP Validation Failed" popup triggered? (${combo.vehicleField === 'none' ? 'Driver given, no Vehicle field: Driver check only' : 'Driver + Vehicle given'})`
        : 'No ULIP checks after submission (Driver / Vehicle not given)';
      await stepNo(ulipTitle, () => this.validateUlipChecklist(result, withUlip, trip, fail));
      await stepNo('Find the Indent in the data table, open View LR Details and validate it', async () => {
        await this.openFromTable(result.indentId);
        try {
          await this.base.validateLrDetails(); // Indent, customer, consignor / consignee, pickup ... shown on the LR details page
        } catch (e) {
          fail(`LR details validation: ${(e as Error).message.split(String.fromCharCode(10))[0]}`);
        }
        const ids = await new ViewLRDetailsPage(this.page).readLrAndTrip();
        result.lrNumber = ids.lrNumber;
        result.tripNumber = ids.tripNumber;
      });
      await stepNo('Check the view icon in View LR Details', () => this.checkIcon(result, expectation.icon, fail));
    } catch (e) {
      fail(`Test stopped: ${(e as Error).message.split('\n')[0]}`);
    } finally {
      await this.evidence(result);
      result.durationSec = Math.round((Date.now() - started) / 1000);
      result.status = result.issues.length === 0 ? 'PASS' : 'FAIL';
      if (!result.actual) result.actual = result.issues.length ? result.issues.join(' | ') : 'As expected';
      else if (result.issues.length) result.actual += ` | ${result.issues.join(' | ')}`;
    }
    return result;
  }

  private async fillFormAndSelect(result: ComboResult): Promise<void> {
    const { s, combo, values } = this;
    const { config, data, log } = s;
    const menuPath = requireValue(config.roles[this.actor].menuPath, `roles.${this.actor}.menuPath`);
    const pickup = computePickup(new Date(), data.timezone, config.schedule.pickupLeadMinutes);
    data.pickupDate = pickup.date;
    data.pickupTime = pickup.time;
    data.pickupIsoDate = pickup.isoDate;
    data.pickupTime24 = pickup.time24;
    data.createdIsoDate = todayIso(new Date(), data.timezone);
    log.info(this.actor, `${combo.id}: ${describeCombo(combo)}`);
    await this.openCreateIndent(menuPath);
    await new CreateIndentPage(this.page).fillIndentDetails(data, config.suite === 'outbound'); // same choice as IndentFlow.createIndent

    const section = new CreateIndentAssignmentSection(this.page);
    if (combo.ba) await section.selectBA(values.baName);
    if (combo.driver) await section.selectDriver(values.driverName);
    if (combo.gps === 'gps') await section.selectGpsDevice(values.gpsDevice);
    if (combo.gps === 'sim') await section.chooseGpsType('SIM');
    if (combo.vehicleField === 'none') {
      // Own Power: no Vehicle Number dropdown; only an optional free-text "Vehicle No" box, which is left empty.
      if (await section.vehicleDropdownPresent()) throw new Error(`a Vehicle dropdown is shown in DRIVER & VEHICLE although ${data.service} has none`);
      const text = await section.vehicleTextValue();
      if (text) throw new Error(`the optional "Vehicle No" box is not empty ("${text}")`);
      this.s.log.pass(this.actor, `${combo.id}: no Vehicle dropdown (${text === null ? 'no Vehicle No box either' : 'optional "Vehicle No" text box left empty'}) - as expected for ${data.service}`);
    } else if (combo.vehicle) {
      await section.selectVehicle(values.vehicle);
    }
    const shown = await section.read();
    result.selected = {
      ba: shown.ba || '(not given)',
      driver: shown.driver || '(not given)',
      gps: shown.gpsType === 'SIM' ? 'SIM Tracking' : shown.gpsDevice ? `GPS Device: ${shown.gpsDevice}` : '(not given)',
      vehicle: combo.vehicleField === 'none' ? '(no Vehicle dropdown; Vehicle No box left empty)' : shown.vehicle || '(not given)',
    };
    // What the form shows must be exactly what this combination asked for.
    const mismatch: string[] = [];
    if (combo.ba !== !!shown.ba) mismatch.push(`BA ${combo.ba ? 'was not selected' : 'is filled'}`);
    if (combo.driver !== !!shown.driver) mismatch.push(`Driver ${combo.driver ? 'was not selected' : 'is filled'}`);
    if (combo.vehicleField === 'dropdown' && combo.vehicle !== !!shown.vehicle) mismatch.push(`Vehicle ${combo.vehicle ? 'was not selected' : 'is filled'}`);
    if (combo.gps === 'gps' && !shown.gpsDevice) mismatch.push('GPS Device was not selected');
    if (combo.gps === 'sim' && shown.gpsType !== 'SIM') mismatch.push('SIM Tracking was not selected');
    if (combo.gps === 'none' && shown.gpsDevice) mismatch.push('GPS Device is filled');
    if (mismatch.length) throw new Error(`The form does not show the combination: ${mismatch.join('; ')}`);
  }

  /**
   * Opens Create Indent from the menu. After a few indents the portal sometimes shows a blank form (a script error on the page);
   * when the "Vehicle" type button is not there the page is reloaded and the menu is used again (up to 3 tries).
   */
  private async openCreateIndent(menuPath: string[]): Promise<void> {
    const typeButton = this.page.getByRole('button', { name: this.s.data.type, exact: true });
    for (let attempt = 1; ; attempt++) {
      await new IndentPage(this.page).openMenu(menuPath);
      await waitForLoader(this.page, 30_000);
      if (await typeButton.waitFor({ state: 'visible', timeout: 20_000 }).then(() => true, () => false)) return;
      if (attempt >= 3) return; // fillIndentDetails reports what is missing
      this.s.log.warn(this.actor, `Create Indent did not open properly (try ${attempt}/3) - reloading the page`);
      await this.page.reload({ waitUntil: 'domcontentloaded' }).catch(() => undefined);
      await waitForLoader(this.page, 30_000);
    }
  }

  /** Clicks Next once. Blocked combinations must show the validation text and must not open the consignor section. */
  private async clickNext(result: ComboResult, blocked: boolean, message: RegExp | undefined, fail: (m: string) => void): Promise<void> {
    const section = new CreateIndentAssignmentSection(this.page);
    if (!blocked) {
      await new CreateIndentPage(this.page).clickNext(this.s.data.customer);
      if (await section.validationMessage().isVisible().catch(() => false)) {
        result.validationMessage = ((await section.validationMessage().innerText()) ?? '').trim();
        fail(`Next was refused although the combination is allowed: "${result.validationMessage}"`);
      }
      return;
    }
    await this.page.getByRole('button', { name: 'Next', exact: true }).click();
    await waitForLoader(this.page, 30_000);
    await waitForLoadingToFinish(this.page).catch(() => undefined);
    const text = section.validationMessage();
    const shown = await text.waitFor({ state: 'visible', timeout: 10_000 }).then(() => true, () => false);
    if (shown) result.validationMessage = ((await text.innerText()) ?? '').replace(/\s+/g, ' ').trim();
    if (!shown) fail('the portal showed NO validation message at Next');
    else if (message && !message.test(result.validationMessage)) fail(`unexpected validation message: "${result.validationMessage}"`);
    const opened = await this.page.locator('fieldset').first().isVisible().catch(() => false);
    if (opened) fail('the portal moved on to the Consignor / Consignee section although it should have been blocked');
  }

  private async fillConsignmentAndSave(): Promise<void> {
    const form = new CreateIndentPage(this.page);
    const suite = this.s.config.suite; // the same per-company search choices as IndentFlow.createIndent
    await form.fillConsignorConsigneeAndPickup(this.s.data, suite !== 'inbound', suite === 'mll' ? 'code' : 'text', suite === 'outbound' ? 'codeExact' : undefined);
    await form.save();
  }

  /** Looks at the LR row of View LR Details: is the view icon there, what does it show, which actions are offered. */
  private async checkIcon(result: ComboResult, expected: 'shown' | 'not shown', fail: (m: string) => void): Promise<void> {
    const row = this.po.lrRow(result.lrNumber);
    await row.waitFor({ state: 'visible', timeout: 30_000 });
    const icon = row.locator('button.btn-info-icon, button[title*="Assigned" i]').first();
    const iconShown = await icon.isVisible().catch(() => false);
    const assign = await this.po.assignButton(row).isVisible().catch(() => false);
    const dispatchText = ((await row.innerText().catch(() => '')) ?? '').replace(/\s+/g, ' ');
    const dispatch = /dispatch/i.test(dispatchText);
    result.rowActions = [assign ? 'Assign Driver & BA' : '', dispatch ? 'Dispatch' : ''].filter(Boolean).join(' + ') || '(none)';
    result.iconActual = iconShown ? 'shown' : 'not shown';
    if (iconShown) {
      try {
        const d = await this.po.readHoverDetails(row);
        result.iconDetails = { ba: d['BA'] ?? '', vehicle: d['Vehicle No'] ?? '', driver: d['Driver'] ?? '', gps: d['GPS Device'] ?? '' };
      } catch (e) {
        fail(`the icon is shown but its details could not be read: ${(e as Error).message.split('\n')[0]}`);
      }
    }
    if (iconShown !== (expected === 'shown')) fail(`view icon is ${iconShown ? 'SHOWN' : 'NOT shown'} but was expected ${expected === 'shown' ? 'SHOWN' : 'NOT shown'}`);
    if (iconShown) this.checkIconValues(result, fail);
  }

  /** The icon must list exactly the values that were given on the form, and nothing else. */
  private checkIconValues(result: ComboResult, fail: (m: string) => void): void {
    const { combo, values } = this;
    const d = result.iconDetails;
    const has = (shown: string, wanted: string) => shown.toLowerCase().includes(wanted.toLowerCase());
    const present = (v: string) => !!v && !/^(-|na|n\/a|none|null)$/i.test(v.trim());
    if (combo.ba && !has(d.ba, values.baName)) fail(`icon BA "${d.ba}" does not show "${values.baName}"`);
    if (!combo.ba && present(d.ba)) fail(`icon shows BA "${d.ba}" although no BA was given`);
    if (combo.vehicle && !has(d.vehicle, values.vehicle)) fail(`icon Vehicle No "${d.vehicle}" does not show "${values.vehicle}"`);
    if (!combo.vehicle && present(d.vehicle)) fail(`icon shows Vehicle No "${d.vehicle}" although no vehicle was given`);
    if (combo.driver && !has(d.driver, values.driverName)) fail(`icon Driver "${d.driver}" does not show "${values.driverName}"`);
    if (!combo.driver && present(d.driver)) fail(`icon shows Driver "${d.driver}" although no driver was given`);
    if (combo.gps === 'gps' && !has(d.gps, values.gpsDevice)) fail(`icon GPS Device "${d.gps}" does not show "${values.gpsDevice}"`);
    if (combo.gps !== 'gps' && present(d.gps)) fail(`icon shows GPS Device "${d.gps}" although ${GPS_LABEL[combo.gps]} was chosen`);
  }

  /** Resolves with the createTrip API result (trip number and the ULIP checks the server ran), or undefined if none is seen. */
  private watchCreateTrip(): Promise<CreateTripResult | undefined> {
    return this.page
      .waitForResponse((r) => /\/api\/indent\/createTrip/i.test(r.url()) && r.request().method() === 'POST', { timeout: 150_000 })
      .then(async (r) => {
        const body = (await r.json().catch(() => ({}))) as { status?: string; message?: string; data?: { tripNumber?: string; ulipValidation?: { title: string; isValid: boolean; subTitle?: string }[] } };
        return { httpStatus: r.status(), status: body.status ?? '', message: body.message ?? '', tripNumber: body.data?.tripNumber ?? '', ulip: body.data?.ulipValidation ?? [] };
      })
      .catch(() => undefined);
  }

  /** The ULIP checks the portal must list: 12, or only Licence Validity for the Own Power-SURFACE service. */
  private ulipChecks(): readonly string[] {
    return this.s.data.service.trim().toLowerCase() === OWN_POWER_SERVICE.toLowerCase() ? OWN_POWER_ULIP_CHECKS : ULIP_CHECKS;
  }

  /**
   * After Submit the portal creates the trip (createTrip, which runs the ULIP checks - this can take ~50 s).
   *
   * Driver given (with a Vehicle, or no Vehicle field at all): the server must have run the expected checks (12, or only
   * Licence Validity for Own Power). Then: is a "ULIP Validation Failed" popup triggered? It must appear when (and only when)
   * a check is NOT valid. When any ULIP popup is shown, every line of text in it is recorded with its colour (Green / Red),
   * the red lines must be the failed checks, and OK / Close is clicked.
   * Driver not given: no ULIP checks may be run and no ULIP popup may be shown.
   */
  private async validateUlipChecklist(result: ComboResult, expected: boolean, trip: Promise<CreateTripResult | undefined>, fail: (m: string) => void): Promise<void> {
    const id = result.combo.id;
    const wanted = this.ulipChecks();
    const api = await trip;
    const rec = result.ulip;
    rec.expected = expected;
    rec.serverChecks = api?.ulip ?? [];
    if (api && (api.httpStatus >= 400 || (api.status && api.status.toLowerCase() !== 'success'))) fail(`createTrip failed: HTTP ${api.httpStatus} ${api.message}`);
    const ulipPopup = this.page
      .getByRole('dialog')
      .filter({ hasText: /ULIP/i })
      .or(this.page.locator('.modal.show, .swal2-popup, .cdk-overlay-pane, mat-dialog-container').filter({ hasText: /ULIP/i }))
      .last();
    const shown = await ulipPopup.waitFor({ state: 'visible', timeout: expected ? 15_000 : 8_000 }).then(() => true, () => false);
    if (shown) await this.capturePopup(ulipPopup, result);

    if (!expected) {
      if (rec.serverChecks.length) fail(`ULIP checks were run although no Driver was given with the vehicle (${rec.serverChecks.length} returned)`);
      if (shown) fail(`a ULIP popup ("${rec.headline}") was shown although no ULIP check was expected`);
      result.checklist = shown ? `ULIP popup SHOWN (not expected): ${rec.headline}` : 'No ULIP checks, no popup (as expected)';
      return;
    }

    // What the server ran.
    const invalid = rec.serverChecks.filter((u) => !u.isValid);
    if (!api) fail('the createTrip response (with the ULIP results) was not seen within 150 s');
    else {
      const names = new Set(rec.serverChecks.map((u) => u.title.trim().toLowerCase()));
      const missing = wanted.filter((w) => !names.has(w.toLowerCase()));
      const extra = rec.serverChecks.filter((u) => !wanted.some((w) => w.toLowerCase() === u.title.trim().toLowerCase())).map((u) => u.title);
      if (missing.length) fail(`ULIP: check(s) not run by the server: ${missing.join(', ')}`);
      if (extra.length) fail(`ULIP: unexpected check(s) run by the server: ${extra.join(', ')}${result.combo.vehicleField === 'none' ? ' (only the Driver check, Licence Validity, is expected)' : ''}`);
    }
    const serverText = api ? `server: ${rec.serverChecks.length - invalid.length}/${rec.serverChecks.length} valid${invalid.length ? ` (NOT valid: ${invalid.map((u) => u.title).join(', ')})` : ''}` : 'server result not seen';

    // Is a "ULIP Validation Failed" popup triggered? It must be exactly when a check is not valid.
    const failedPopup = shown && /fail/i.test(rec.headline);
    if (invalid.length && !failedPopup) fail(`ULIP: ${invalid.length} check(s) NOT valid on the server but no "ULIP Validation Failed" popup was triggered`);
    if (!invalid.length && failedPopup) fail('ULIP: a "ULIP Validation Failed" popup was triggered although the server returned every check as valid');
    if (failedPopup) {
      // The red lines must be the failed checks; the checks that passed must not be red.
      const red = rec.lines.filter((l) => l.colour === 'Red').map((l) => l.text.toLowerCase());
      for (const u of invalid) if (!red.some((t) => t.includes(u.title.toLowerCase()))) fail(`ULIP popup: failed check "${u.title}" is not shown in red`);
      for (const u of rec.serverChecks.filter((x) => x.isValid)) if (red.some((t) => t === u.title.toLowerCase())) fail(`ULIP popup: "${u.title}" is shown in red although it passed`);
    }
    const popupText = shown
      ? `${failedPopup ? '"ULIP Validation Failed" popup TRIGGERED' : `ULIP popup shown: "${rec.headline}"`} - ${rec.lines.filter((l) => l.colour === 'Green').length} green / ${rec.lines.filter((l) => l.colour === 'Red').length} red line(s) (see "ULIP Popup" sheet)`
      : 'No "ULIP Validation Failed" popup triggered';
    result.checklist = `${popupText} | ${serverText}`;
    this.s.log[result.issues.length ? 'fail' : 'pass'](this.actor, `${id}: ${result.checklist}`);
  }

  /** Records the headline and every line of text of the ULIP popup with its colour, keeps a screenshot, then closes it. */
  private async capturePopup(popup: Locator, result: ComboResult): Promise<void> {
    const rec = result.ulip;
    rec.popupShown = true;
    await waitForLoader(this.page, 30_000).catch(() => undefined);
    const raw = (await popup.innerText().catch(() => '')) ?? '';
    rec.headline = (raw.split(/\r?\n/).map((l) => l.trim()).find((l) => /ulip/i.test(l)) ?? raw.replace(/\s+/g, ' ').trim()).slice(0, 160);
    rec.lines = await popup.evaluate((root): UlipPopupLine[] => {
      const classify = (rgb: string): string => {
        const m = rgb.match(/\d+(\.\d+)?/g);
        if (!m || m.length < 3) return 'Other';
        const [r, g, b] = m.map(Number);
        if (g > r + 40 && g >= b) return 'Green';
        if (r > g + 60 && r > b + 30) return 'Red';
        return 'Other';
      };
      const iconOf = (el: HTMLElement): string => {
        let row: HTMLElement | null = el;
        for (let i = 0; i < 3 && row && row !== root; i++, row = row.parentElement) {
          const icon = row.querySelector('svg, mat-icon, i, [class*="icon"]') as HTMLElement | null;
          if (icon && icon !== el) {
            const st = getComputedStyle(icon);
            return icon.tagName.toLowerCase() === 'svg' && st.fill && st.fill !== 'none' ? st.fill : st.color;
          }
        }
        return '';
      };
      const out: UlipPopupLine[] = [];
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const text = (n.textContent ?? '').replace(/\s+/g, ' ').trim();
        const el = n.parentElement;
        if (!text || !el) continue;
        const st = getComputedStyle(el);
        if (st.display === 'none' || st.visibility === 'hidden') continue;
        const iconRgb = iconOf(el);
        const textColour = classify(st.color);
        out.push({ text, colour: textColour !== 'Other' ? textColour : iconRgb ? classify(iconRgb) : 'Other', textRgb: st.color, iconRgb });
      }
      return out;
    });
    rec.image = await popupImage(popup); // shown in the report's "View ULIP checks" popup
    await this.shot(`${result.combo.id}-ulip-popup`);
    const close = popup.getByRole('button', { name: /^\s*(ok|close|okay)\s*$/i }).first();
    if (await close.isVisible().catch(() => false)) await close.click().catch(() => undefined);
    else await popup.locator('.close, button[aria-label*="close" i]').first().click().catch(() => undefined);
    await popup.waitFor({ state: 'hidden', timeout: 15_000 }).catch(() => undefined);
    await waitForLoadingToFinish(this.page).catch(() => undefined);
  }

  private async shot(name: string): Promise<void> {
    try {
      const file = test.info().outputPath(`${name}.png`);
      fs.writeFileSync(file, await this.page.screenshot({ fullPage: true }));
      await test.info().attach(name, { path: file, contentType: 'image/png' });
    } catch {
      /* evidence only */
    }
  }

  /**
   * Faster than the search form: the new indent is read straight from the data table (no filter, no search type) and its
   * View icon is clicked. If the row is not listed yet the page is refreshed and the table is read again (up to 4 times).
   */
  private async openFromTable(indentId: string): Promise<void> {
    const table = new IndentSearchPage(this.page);
    let row: Locator | undefined;
    for (let attempt = 1; attempt <= 4; attempt++) {
      await waitForLoadingToFinish(this.page).catch(() => undefined);
      const candidate = table.rowsFor(indentId).first();
      if (await candidate.waitFor({ state: 'visible', timeout: 20_000 }).then(() => true, () => false)) {
        row = candidate;
        break;
      }
      this.s.log.warn(this.actor, `Indent ${indentId} is not in the data table yet - refreshing the page (${attempt}/4)`);
      await this.page.reload({ waitUntil: 'domcontentloaded' }).catch(() => undefined);
      await waitForLoader(this.page, 30_000);
    }
    if (!row) throw new Error(`Indent ${indentId} was not found in the data table after 4 refreshes`);
    this.s.log.pass(this.actor, `Indent ${indentId} found directly in the data table`);
    const lr = new ViewLRDetailsPage(this.page);
    await lr.openFor(row);
    await lr.waitUntilLoaded(indentId, this.s.data.referenceNumber);
  }

  /** Diagnostic: screenshot + text of every dialog / popup on screen right now (used to see the post-submit checklist). */
  private async snapshotOverlays(result: ComboResult, tag: string): Promise<void> {
    try {
      await this.page.waitForTimeout(4_000);
      const texts = await this.page.locator('mat-dialog-container, .modal.show, .swal2-popup, [role="dialog"], .cdk-overlay-pane').allInnerTexts();
      const joined = texts.map((t) => t.replace(/\s+/g, ' ').trim()).filter(Boolean).join(' || ');
      this.s.log.info(this.actor, `${result.combo.id} ${tag}: dialogs on screen: ${joined || '(none)'}`);
      const file = test.info().outputPath(`${result.combo.id}-${tag}.png`);
      fs.writeFileSync(file, await this.page.screenshot({ fullPage: true }));
      await test.info().attach(`${result.combo.id}-${tag}`, { path: file, contentType: 'image/png' });
    } catch {
      /* diagnostic only */
    }
  }

  private async evidence(result: ComboResult): Promise<void> {
    try {
      const file = test.info().outputPath(`${result.combo.id}.png`);
      fs.writeFileSync(file, await this.page.screenshot({ fullPage: true }));
      result.evidence = file;
      await test.info().attach(`${result.combo.id}-screenshot`, { path: file, contentType: 'image/png' });
    } catch {
      /* evidence is best effort (the page may already be closed) */
    }
  }
}
