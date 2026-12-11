import { expect, test, type Locator } from '@playwright/test';
import { assignmentConfig, OWN_POWER_SERVICE, OWN_POWER_ULIP_CHECKS, ULIP_CHECKS, type AssignmentSettings } from '../../config/assignment.config';
import type { ScenarioContext } from '../../fixtures/auth.fixture';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { AssignDriverBAPage, type AssignmentSelection } from '../AssignDriverBAPage';
import { IndentPage } from '../IndentPage';
import { IndentSearchPage } from '../IndentSearchPage';
import { ViewLRDetailsPage } from '../ViewLRDetailsPage';
import type { Role, SessionRole } from '../types/dealer.types';
import { dismissCookieBanner } from '../../utilities/ui';
import { ulipPage, type UlipView } from '../../utilities/report/ulipView';

const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * Assign Driver & BA, shared by Inbound, MLL and Outbound. The company-specific classes below only choose the company
 * settings; every value (BA, driver, vehicle, GPS/SIM, who assigns) comes from config/assignment.config.ts.
 *
 * Run order: the creator's session is already closed (logout) by the caller; this class logs in as the assigning role
 * (never interchanged: see `assignedBy` in the config), searches the SAME Indent ID, opens View LR Details, assigns,
 * validates the 12 ULIP checks and the Dispatch button / hover details.
 */
export abstract class AssignDriverBABase {
  protected readonly cfg: AssignmentSettings;
  readonly assigner: SessionRole;
  private row?: Locator;
  private popup?: Locator;
  private ulipPassed = 0;
  private ulipTotal = 0;
  /** Own Power-SURFACE shows one ULIP check (Licence Validity); every other service shows all 12. */
  private ulipChecks(): readonly string[] {
    return this.s.dataFor(this.creator).service.trim().toLowerCase() === OWN_POWER_SERVICE.toLowerCase() ? OWN_POWER_ULIP_CHECKS : ULIP_CHECKS;
  }
  /** The vehicle actually used (the configured one, or the random text typed into a free-text box). */
  private vehicleUsed?: string;
  /** What the popup showed just before Submit Assignment; the later validations compare against THIS, trip-wise. */
  private captured?: AssignmentSelection;
  private readonly page$: () => import('@playwright/test').Page;
  private pageObject?: AssignDriverBAPage;

  constructor(protected readonly s: ScenarioContext, protected readonly creator: Role, cfg: AssignmentSettings) {
    this.cfg = cfg;
    this.assigner = cfg.assignedBy[creator];
    this.page$ = () => this.s.roles.get(this.assigner).page;
  }

  private get page() {
    return this.page$();
  }
  private get po(): AssignDriverBAPage {
    return (this.pageObject ??= new AssignDriverBAPage(this.page, this.cfg));
  }
  private get indentId(): string {
    const id = this.s.dataFor(this.creator).indentId;
    if (!id) throw new Error('No Indent ID is available to assign (create the indent first, or set INDENT_ID for an assignment-only run).');
    return id;
  }
  private note(type: string, description: string): void {
    test.info().annotations.push({ type: `assign.${type}`, description });
  }

  /** Whole assignment as report-friendly steps. */
  /** `firstStep` continues the numbering of the Create Indent steps (Step 1..9), so the report reads Step 10, 11 ... */
  async run(firstStep = 1): Promise<void> {
    let n = firstStep - 1;
    const step = (title: string, body: () => Promise<void>) => test.step(`Step ${++n}: ${title}`, body);
    this.note('createdBy', this.creator);
    this.note('assignedBy', this.assigner);
    this.note('direction', this.cfg.direction);
    await step(`Login as ${this.assigner}`, () => this.login());
    await step('Search the Indent', () => this.searchIndent());
    await step('Verify Indent details', () => this.verifyIndentDetails());
    await step('Open View LR Details', () => this.openLRDetails());
    await step('Click Assign Driver & BA', () => this.clickAssignDriverBA());
    await step('Select BA', () => this.selectBA());
    await step('Select Driver', () => this.selectDriver());
    await step('Select GPS / SIM', () => this.selectGPSDeviceType());
    // SIM: there is no GPS Device to select, so that step (and its report row) does not exist.
    if (this.cfg.gps.deviceType === 'GPS') await step('Select GPS Device', () => this.selectGPSDevice());
    await step('Select Vehicle', () => this.selectVehicle());
    await step('Submit Assignment', () => this.submitAssignment());
    await step('Validate ULIP checks', () => this.validateULIPChecks());
    await step('Validate assignment hover details', () => this.validateAssignmentHoverDetails());
    await step('Dispatch the Trip', () => this.dispatchTrip());
    await step(`Logout ${this.assigner}`, async () => { await this.s.roles.close(this.assigner); });
  }

  async login(): Promise<void> {
    const nav = this.cfg.navigation[this.assigner];
    if (!nav) throw new Error(`No navigation configured for ${this.assigner} in config/assignment.config.ts`);
    // A failed login leaves no session behind, so it is safe to try again (the QA portal sometimes resets a connection right after a logout).
    let session: Awaited<ReturnType<typeof this.s.roles.open>> | undefined;
    for (let attempt = 1; !session; attempt++) {
      try {
        session = await this.s.roles.open(this.assigner, nav);
      } catch (e) {
        if (attempt >= 3) throw e;
        this.s.log.warn(this.assigner, `${this.assigner} login attempt ${attempt}/3 failed (${(e as Error).message.split('\n')[0]}) - trying again`);
        await new Promise((r) => setTimeout(r, 5_000));
      }
    }
    await dismissCookieBanner(session.page);
    if (Array.isArray(nav.menuPath) && nav.menuPath.length) await new IndentPage(session.page).openMenu(nav.menuPath);
    await dismissCookieBanner(session.page);
  }

  async searchIndent(): Promise<void> {
    await new IndentSearchPage(this.page).searchUntilListed(this.indentId);
    this.s.log.pass(this.assigner, `Search returned Indent ${this.indentId}`);
  }

  async verifyIndentDetails(): Promise<void> {
    const search = new IndentSearchPage(this.page);
    const row = await search.singleRowFor(this.indentId); // exact Indent ID match, exactly one row
    const shown = await search.readRow(row, ['Indent ID']);
    expect(norm(shown['Indent ID'] ?? ''), 'the returned Indent ID should equal the generated one').toBe(norm(this.indentId));
    this.s.log.pass(this.assigner, `Indent ${this.indentId} found`, this.indentId, shown['Indent ID']);
  }

  async openLRDetails(): Promise<void> {
    const search = new IndentSearchPage(this.page);
    const lr = new ViewLRDetailsPage(this.page);
    await lr.openFor(await search.singleRowFor(this.indentId));
    const ids = await lr.readLrAndTrip(); // also waits for the LR table
    const data = this.s.dataFor(this.creator);
    if (data.lrNumber && data.lrNumber !== ids.lrNumber) {
      throw new Error(`LR mismatch for Indent ${this.indentId}: created with LR ${data.lrNumber}, the assigning login sees LR ${ids.lrNumber}`);
    }
    if (data.tripNumber && data.tripNumber !== ids.tripNumber) {
      throw new Error(`Trip mismatch for Indent ${this.indentId}: created with Trip ${data.tripNumber}, the assigning login sees Trip ${ids.tripNumber}`);
    }
    data.lrNumber ??= ids.lrNumber;
    data.tripNumber ??= ids.tripNumber;
    this.note('indentId', this.indentId);
    this.note('lrNumber', data.lrNumber);
    this.note('tripNumber', data.tripNumber);
    this.row = this.po.lrRow(data.lrNumber);
    this.s.log.pass(this.assigner, `LR ${data.lrNumber} / Trip ${data.tripNumber} match the created indent`);
  }

  async clickAssignDriverBA(): Promise<void> {
    this.popup = await this.po.open(this.row!);
  }

  async selectBA(): Promise<void> {
    const shown = await this.po.selectBA(this.popup!);
    this.note('ba', shown);
    this.s.log.pass(this.assigner, 'BA selected', `${this.cfg.ba.name}-${this.cfg.ba.code}`, shown);
  }

  async selectDriver(): Promise<void> {
    const shown = await this.po.selectDriver(this.popup!);
    this.note('driver', shown);
    this.s.log.pass(this.assigner, 'Driver selected', this.cfg.driver.name, shown);
  }

  async selectGPSDeviceType(): Promise<void> {
    await this.po.selectGpsDeviceType(this.popup!);
    this.note('gpsType', this.cfg.gps.deviceType);
    this.s.log.pass(this.assigner, `${this.cfg.gps.deviceType} selected`);
    if (this.cfg.gps.deviceType === 'SIM') await this.po.selectGpsDevice(this.popup!); // only checks that the GPS Device dropdown disappeared; nothing is selected or reported
  }

  async selectGPSDevice(): Promise<void> {
    const shown = await this.po.selectGpsDevice(this.popup!);
    if (!shown) return;
    this.note('gpsDevice', shown);
    this.s.log.pass(this.assigner, 'GPS device selected', this.cfg.gps.deviceName, shown);
  }

  async selectVehicle(): Promise<void> {
    const shown = await this.po.selectVehicle(this.popup!, this.s.dataFor(this.creator).service);
    this.vehicleUsed = shown;
    this.note('vehicle', shown);
    this.s.log.pass(this.assigner, 'Vehicle selected', this.cfg.vehicle, shown);
  }

  /** Validates every selection still shown in the popup, then clicks Submit Assignment. */
  async submitAssignment(): Promise<void> {
    // 1. Capture what is actually selected in the popup (read back from the screen, not copied from the config).
    const c = await this.po.readSelections(this.popup!);
    this.captured = c;
    // 2. Every mandatory selection must be what the config asked for.
    const has = (shown: string, wanted: string) => norm(shown).includes(norm(wanted));
    const problems: string[] = [];
    if (!has(c.ba, this.cfg.ba.name)) problems.push(`BA shows "${c.ba}", expected "${this.cfg.ba.name}"`);
    if (!has(c.driver, this.cfg.driver.name)) problems.push(`Driver shows "${c.driver}", expected "${this.cfg.driver.name}"`);
    if (c.gpsType !== this.cfg.gps.deviceType) problems.push(`GPS Device Type is ${c.gpsType}, expected ${this.cfg.gps.deviceType}`);
    if (c.gpsType === 'GPS' && !has(c.gpsDevice ?? '', this.cfg.gps.deviceName)) problems.push(`GPS Device shows "${c.gpsDevice}", expected "${this.cfg.gps.deviceName}"`);
    if (!c.vehicle || (this.vehicleUsed && !has(c.vehicle, this.vehicleUsed))) problems.push(`Vehicle shows "${c.vehicle}", expected "${this.vehicleUsed ?? this.cfg.vehicle}"`);
    if (!c.trip) problems.push('the Trip number is not shown in the popup');
    if (problems.length) throw new Error(`Before Submit Assignment: ${problems.join('; ')}`);
    this.saveCaptured(c);
    await this.po.submit(this.popup!);
  }

  /** Trip-wise record of what was assigned: attached to the test, noted in the report and written to reports/dealer/assignments/<trip>.json. */
  private saveCaptured(c: AssignmentSelection): void {
    const record = { company: this.cfg.company, createdBy: this.creator, assignedBy: this.assigner, indentId: this.indentId, lrNumber: this.s.dataFor(this.creator).lrNumber, ...c, capturedAt: new Date().toISOString() };
    this.note('trip', c.trip);
    const file = test.info().outputPath(`assignment-${c.trip}.json`);
    fs.writeFileSync(file, JSON.stringify(record, null, 2));
    void test.info().attach(`assignment-${c.trip}`, { path: file, contentType: 'application/json' });
    const dir = path.join('reports', 'dealer', 'assignments');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${c.trip}.json`), JSON.stringify(record, null, 2));
    this.s.log.pass(this.assigner, `Assignment captured for Trip ${c.trip}: BA "${c.ba}", Driver "${c.driver}", ${c.gpsType}${c.gpsDevice ? ` ${c.gpsDevice}` : ''}, Vehicle "${c.vehicle}"`);
  }

  /**
   * The ULIP checks for the report, in the portal popup's layout (green tick / red cross per check, with its text) and the
   * screenshot of the popup: "ulip-view" is read by the summary report ("View ULIP checks" link), "ULIP checks" is a page of its own.
   */
  private async attachUlipView(headline: string, checks: readonly string[], failures: { name: string; message: string }[], image?: string): Promise<void> {
    const view: UlipView = {
      headline: /ulip validation \w+/i.exec(headline)?.[0] ?? (failures.length ? 'ULIP Validation Failed' : 'ULIP Validation Passed'),
      source: `ULIP popup shown in the portal after Submit Assignment (${this.assigner} login)`,
      checks: [
        ...checks.map((title) => {
          const f = failures.find((x) => x.name === title);
          return { title, ok: !f, text: f?.message };
        }),
        ...failures.filter((f) => !checks.includes(f.name)).map((f) => ({ title: f.name, ok: false, text: f.message })),
      ],
      image,
    };
    const info = test.info();
    // Written as a file: the summary report reads attachments by path.
    const file = info.outputPath('ulip-view.json');
    fs.writeFileSync(file, JSON.stringify(view));
    await info.attach('ulip-view', { path: file, contentType: 'application/json' }).catch(() => undefined);
    await info.attach('ULIP checks', { body: ulipPage(`ULIP checks - ${this.cfg.company}`, view), contentType: 'text/html' }).catch(() => undefined);
  }

  async validateULIPChecks(): Promise<void> {
    const { popup, outcome, headline, checks, image } = await this.po.readUlip(this.cfg.company === 'OB' ? 'any' : this.ulipChecks());
    await this.attachUlipView(headline, checks, outcome.failures, image);
    // The assignment counts as submitted when the portal shows "Challan created successfully" (it appears with the ULIP popup).
    const challan = this.page.getByText(/challan created successfully/i).first();
    if (await challan.waitFor({ state: 'visible', timeout: 10_000 }).then(() => true, () => false)) {
      this.note('challan', 'Challan created successfully');
      this.s.log.pass(this.assigner, 'Assignment submitted: "Challan created successfully" shown', 'Challan created successfully', 'Challan created successfully');
    } else {
      this.note('challan', 'notification not caught on screen (ULIP and Dispatch are validated instead)');
      this.s.log.warn(this.assigner, '"Challan created successfully" was not caught on screen (the toast is short-lived); ULIP result and the Dispatch button are validated instead');
    }
    this.ulipPassed = outcome.passed;
    this.ulipTotal = outcome.total;
    this.note('ulip', `${outcome.passed}/${outcome.total} checks passed`);
    // Outbound: no fixed list - the headline must say passed with the number of checks listed (at least 1), all green.
    const headlineOk = this.cfg.company === 'OB'
      ? /ulip validation passed/i.test(headline) && outcome.total >= 1
      : /ulip validation passed/i.test(headline) && new RegExp(`all\\s*${outcome.total}\\s*checks?\\s*passed`, 'i').test(headline);
    if (outcome.failures.length || !headlineOk) {
      await test.info().attach('screenshot-ulip-failure', { body: await this.page.screenshot({ fullPage: true }), contentType: 'image/png' });
      const lines = outcome.failures.map((f) => `${f.name}: ${f.message}`);
      this.note('ulip', `FAILED - ${lines.join(' | ') || headline}`);
      this.s.log.fail(this.assigner, `ULIP validation failed: ${lines.join(' | ') || headline}`);
      throw new Error(`ULIP validation did not pass (${outcome.passed}/${outcome.total}). ${lines.join(' | ') || `Popup says: ${headline}`}. The assignment is NOT reported as successful.`);
    }
    this.s.log.pass(this.assigner, `ULIP Validation Passed - all ${outcome.total} listed check(s) passed`);
    await this.po.confirmUlip(popup); // OK only after every check passed
  }

  /** Driver, BA, vehicle and GPS are validated (hover step) - now Dispatch: loader, "In Progress", refresh every 10 s until "Dispatched". */
  async dispatchTrip(): Promise<void> {
    const maxMinutes = Number(process.env.DISPATCH_TIMEOUT_MIN) || 10;
    const secs = await this.po.dispatchTrip(this.row!, maxMinutes, (m) => this.s.log.info(this.assigner, `[dispatch] ${m}`));
    this.note('dispatch', `Dispatched (${secs}s)`);
    this.s.log.pass(this.assigner, `Trip ${this.captured?.trip ?? ''} Dispatched`, 'Dispatched', 'Dispatched');
  }

  async validateDispatchButton(): Promise<void> {
    const problems = await this.po.dispatchProblems(this.row!);
    if (problems.length) throw new Error(`Dispatch validation failed: ${problems.join('; ')}`);
    this.s.log.pass(this.assigner, 'Assign Driver & BA replaced by Dispatch');
  }

  async validateAssignmentHoverDetails(): Promise<void> {
    await this.validateDispatchButton(); // still checked (fails the test if wrong), but no longer a separate report step or row
    const shown = await this.po.readHoverDetails(this.row!);
    const bad: string[] = [];
    const expectIn = (field: string, value: string, wanted: string[]) => {
      const missing = wanted.filter((w) => !norm(value).includes(norm(w)));
      if (missing.length) bad.push(`${field}: expected to contain "${missing.join('", "')}", shown "${value || '(not shown)'}"`);
      else this.s.log.pass(this.assigner, `Hover ${field}`, wanted.join(' / '), value);
    };
    // Expected values are the ones captured from the popup for THIS trip (config values only if nothing was captured).
    const c = this.captured;
    const baName = (c?.ba ?? this.cfg.ba.name).replace(/\s*-\s*\d+\s*$/, ''); // "NAME-100001745" is shown as "NAME" on hover
    const [driverName, driverMobile] = c ? c.driver.split(/\s+-\s+/).map((x) => x.trim()) : [this.cfg.driver.name, this.cfg.driver.mobile];
    this.s.log.info(this.assigner, `Validating hover details of Trip ${c?.trip ?? '(unknown)'} against the captured assignment`);
    expectIn('BA', shown['BA'] ?? '', [baName]);
    expectIn('Vehicle No', shown['Vehicle No'] ?? '', [c?.vehicle ?? this.vehicleUsed ?? this.cfg.vehicle]);
    expectIn('Driver', shown['Driver'] ?? '', [driverName, ...(driverMobile ? [driverMobile] : [])]);
    if ((c?.gpsType ?? this.cfg.gps.deviceType) === 'GPS') expectIn('GPS Device', shown['GPS Device'] ?? '', [c?.gpsDevice ?? this.cfg.gps.deviceName]);
    else {
      this.s.log.info(this.assigner, `SIM configured; hover shows GPS Device: "${shown['GPS Device'] ?? '(none)'}"`);
      if (shown['GPS Device'] && norm(shown['GPS Device']).includes(norm(this.cfg.gps.deviceName))) bad.push(`GPS Device "${shown['GPS Device']}" is shown although SIM is configured`);
    }
    this.note('hover', bad.length ? `FAILED - ${bad.join(' | ')}` : 'BA, Vehicle No, Driver and GPS Device match');
    if (bad.length) throw new Error(`Assignment hover details do not match: ${bad.join(' | ')}`);
    this.note('result', `PASS (${this.ulipPassed}/${this.ulipTotal} ULIP checks)`);
  }
}

/** Inbound (IB): Customer -> Operations Inbound; Operations Manager -> Operations Manager. */
export class IB_AssignDriverBA extends AssignDriverBABase {
  constructor(s: ScenarioContext, creator: Role) {
    super(s, creator, assignmentConfig.inbound);
  }
}

/** MLL Inbound: Customer -> Operations MLL; Operations Manager -> MLL Operations Manager. */
export class MLL_AssignDriverBA extends AssignDriverBABase {
  constructor(s: ScenarioContext, creator: Role) {
    super(s, creator, assignmentConfig.mll);
  }
}

/** Outbound (OB): both Customer- and Operations Manager-created indents are assigned by the Operations Manager. */
export class OB_AssignDriverBA extends AssignDriverBABase {
  constructor(s: ScenarioContext, creator: Role) {
    super(s, creator, assignmentConfig.outbound);
  }
}
