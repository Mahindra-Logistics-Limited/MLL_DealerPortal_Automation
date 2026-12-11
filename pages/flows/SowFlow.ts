import { expect, test } from '../../fixtures/auth.fixture';
import type { ScenarioContext } from '../../fixtures/auth.fixture';
import { sowConfig, type SowConfig } from '../../config/sow.config';
import { computePickup } from '../../utilities/dateTimeUtils';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { SowPage, sameSlot, slotMinutes, type SowFormData, type SowRow } from '../SowPage';
import { PENDING, type SessionRole } from '../types/dealer.types';
import { chooseBySearch, formBlock, waitForLoadingToFinish } from '../../utilities/ui';

type Who = 'ba' | 'ba2' | 'ops';

/** Everything entered for one SOW (stored after Save and checked later in the Operations Manager listing). */
export interface SowRecord {
  sowId: string;
  createdBy: string;
  plant: string;
  trailerNumber: string;
  trailerType: string;
  lane1: string;
  lane2: string;
  /** dd/MM/yyyy as entered in the calendar. */
  reportingDate: string;
  timeSlot: string;
  driver: string;
  /** GPS Device the form showed (filled by the portal from the Trailer Number; '' = none for that trailer). */
  gpsDevice: string;
  /** SIM Tracking box as the form showed it (filled from the Trailer Number). */
  simTracking?: string;
  /** GPS Device / SIM Tracking read on each form (Create by the BA, Edit by the BA, Update by the Operations Manager). */
  tracking?: TrackingRead[];
  /** Portal user name of the BA login that created it (header, top right). */
  baLogin: string;
  /** BA Name the creating BA's own listing shows. */
  baName?: string;
  savedMessage: string;
  /** After the Operations Manager's action. */
  status?: string;
  remarks?: string;
  /** What the Operations Manager did (Rejected / Approved / Updated ...), with the confirmation message. */
  action?: string;
  /** Scenario run on this SOW (Rejected / Approved / Updated and Approved) and the status it must end with. */
  scenario?: string;
  expectedStatus?: string;
  /** Confirmation message of the Operations Manager's action. */
  actionMessage?: string;
  /** Data exactly as the BA entered it (the fields above hold the CURRENT data, after an Operations Manager update). */
  entered?: Partial<Pick<SowRecord, 'plant' | 'trailerNumber' | 'trailerType' | 'lane1' | 'lane2' | 'reportingDate' | 'timeSlot' | 'driver'>>;
  /** Portal problems met on the way (shown in the report). */
  notes?: string[];
  /** Fields changed by the Operations Manager's Update: old and new value. */
  changes?: { field: string; before: string; after: string }[];
  /** Fields the BA changed with Edit while the SOW was Pending (created -> modified), and the data after that edit. */
  baChanges?: { field: string; before: string; after: string }[];
  /** Trailer Type the portal suggested for the Trailer Number, when the BA chose another one on the Create form. */
  suggestedTrailerType?: string;
  baModified?: Partial<Pick<SowRecord, 'plant' | 'trailerNumber' | 'trailerType' | 'lane1' | 'lane2' | 'reportingDate' | 'timeSlot' | 'driver'>>;
  /** Every validation made on this SOW (shown in the report). */
  checks: SowCheck[];
}

/** GPS Device / SIM Tracking as one form showed them: never typed or chosen by the test. */
export interface TrackingRead {
  at: string;
  trailer: string;
  gps: string;
  sim: string;
  gpsEditable: boolean;
  simEditable: boolean;
}

/** One validation of an SOW: where it was checked, the field, the expected and shown values. */
export interface SowCheck {
  at: string;
  field: string;
  expected: string;
  shown: string;
  ok: boolean;
}

const norm = (t: string) => t.replace(/\s+/g, ' ').trim().toLowerCase();
/** "LUCKNOW (NORTH 1)" -> name LUCKNOW, bracket NORTH 1; "A002 (A002)" -> A002 / A002. */
const split = (t: string) => {
  const m = /^\s*(.*?)\s*(?:\(([^)]*)\))?\s*$/.exec(t) ?? [];
  return { name: (m[1] ?? t).trim(), bracket: (m[2] ?? '').trim() };
};

/**
 * I2679 - SOW workflow steps shared by the I2679 test cases. Each test case creates its OWN SOW (own data), so the
 * test cases are independent and can run alone or in any order.
 *
 * Logins: BA (SOW_BA_USERNAME) creates; the Operations login (Operations Manager by default, SOW_OPS_ROLE) reviews.
 * Every login is logged out at the end of its part, and the fixture logs out whatever is still open when a step fails.
 */
export class SowFlow {
  private n = 0;
  sowId = '';
  readonly form: SowFormData;
  /** Reporting Date / Time Slot given in .env: used as they are (no moving to a free slot when the portal reports an overlap). */
  private readonly fixedSchedule: boolean;

  constructor(
    private readonly s: ScenarioContext,
    private readonly cfg: SowConfig = sowConfig,
    /** Reporting Date and Time = now + this (default: cfg.reportingLeadMinutes). The expiry test uses a few minutes. */
    private readonly leadMinutes: number = cfg.reportingLeadMinutes,
  ) {
    const r = computePickup(new Date(), process.env.APP_TIMEZONE || 'Asia/Kolkata', leadMinutes);
    // Fixed Reporting Date from .env (SOW_REPORTING_DATE, dd-MM-yyyy or dd/MM/yyyy); else now + leadMinutes.
    const fixed = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(process.env.SOW_REPORTING_DATE?.trim() ?? '');
    if (fixed) {
      const [, d, mo, y] = fixed;
      r.date = `${d.padStart(2, '0')}/${mo.padStart(2, '0')}/${y}`;
      r.isoDate = `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`;
    }
    this.fixedSchedule = Boolean(fixed || process.env.SOW_TIME_SLOT?.trim());
    const value = (k: keyof SowConfig['fields']) => {
      const v = cfg.fields[k].value;
      return v === PENDING ? '' : v;
    };
    // Time Slot: SOW_TIME_SLOT when set; otherwise chosen on the form - the first slot that starts AFTER the current time
    // (user rule: a future slot, never the one the current time falls in).
    this.form = {
      values: {
        plant: value('plant'),
        trailerType: value('trailerType'),
        trailerNumber: value('trailerNumber'),
        timeSlot: value('timeSlot'),
        driver: value('driver'),
        gpsDevice: value('gpsDevice'),
        lane1: value('lane1'),
        lane2: value('lane2'),
      },
      reportingDate: r.date,
      reportingIsoDate: r.isoDate,
      reportingTime: r.time,
      reportingTime24: r.time24,
    };
  }

  role(who: Who): SessionRole {
    return who === 'ops' ? this.cfg.opsRole : who;
  }

  label(who: Who): string {
    if (who === 'ba2') return 'BA 2';
    return who === 'ba' ? 'BA' : this.cfg.opsRole === 'operationsManager' ? 'Operations Manager (Outbound)' : 'Operations';
  }

  step<T>(title: string, body: () => Promise<T>): Promise<T> {
    return test.step(`Step ${++this.n}: ${title}`, body);
  }

  /** Shown in the reports: SOW ID, status, logins (annotations "sow.<name>"). */
  note(type: string, description: string): void {
    test.info().annotations.push({ type: `sow.${type}`, description });
  }

  page(who: Who): SowPage {
    return new SowPage(this.s.roles.get(this.role(who)).page, this.cfg);
  }

  async login(who: Who): Promise<SowPage> {
    await this.step(`Login as ${this.label(who)}`, async () => {
      await this.s.roles.open(this.role(who), this.cfg.navigation[who]);
    });
    this.noteLogin(who);
    return this.page(who);
  }

  /**
   * Shows in the HTML report which login was used (annotation "login": "<who> | <BA name> | <User ID>").
   * Only the User ID: the password stays in .env and is never written to the report.
   */
  private noteLogin(who: Who): void {
    const username = this.s.roles.has(this.role(who)) ? this.s.roles.get(this.role(who)).username : '';
    const baName = who === 'ops' ? '' : this.cfg.baNames[who] ?? '';
    const description = [this.label(who) === 'BA' ? 'BA 1' : this.label(who), baName, username].join(' | ');
    const notes = test.info().annotations;
    if (!notes.some((a) => a.type === 'login' && a.description === description)) notes.push({ type: 'login', description });
  }

  async logout(who: Who): Promise<void> {
    await this.step(`Logout ${this.label(who)}`, () => this.s.roles.close(this.role(who)));
  }

  async openSow(who: Who): Promise<SowPage> {
    const p = this.page(who);
    await this.step(`Open ${this.cfg.menuPath.join(' > ')} (${this.label(who)})`, () => p.open());
    return p;
  }

  // ---------------- BA: create ----------------

  /** BA: Create SOW with the configured data; the new SOW ID is read from the message, else from the listing. */
  /** SOW ID created by each BA in this test (ba = this.sowId). */
  readonly idBy: Partial<Record<'ba' | 'ba2', string>> = {};

  /**
   * Form values for a BA. BA 2 uses the same values unless overridden in .env with SOW_BA2_<FIELD>
   * (SOW_BA2_PLANT, SOW_BA2_TRAILER_TYPE, SOW_BA2_TRAILER_NUMBER, SOW_BA2_TIME_SLOT, SOW_BA2_DRIVER, SOW_BA2_GPS_DEVICE,
   * SOW_BA2_LANE1, SOW_BA2_LANE2),
   * for when each BA has its own trailers / drivers.
   */
  valuesFor(by: 'ba' | 'ba2'): SowFormData['values'] {
    const base = this.form.values;
    if (by === 'ba') return { ...base };
    const env = (k: string) => process.env[`SOW_BA2_${k}`]?.trim() || undefined;
    return {
      plant: env('PLANT') ?? base.plant,
      trailerType: env('TRAILER_TYPE') ?? base.trailerType,
      trailerNumber: env('TRAILER_NUMBER') ?? base.trailerNumber,
      timeSlot: env('TIME_SLOT') ?? base.timeSlot,
      // Driver / GPS device belong to a BA: BA 2 never reuses BA 1's (empty = Driver left blank, SIM Tracking ticked).
      driver: env('DRIVER') ?? '',
      gpsDevice: env('GPS_DEVICE') ?? '',
      lane1: env('LANE1') ?? base.lane1,
      lane2: env('LANE2') ?? base.lane2,
    };
  }

  /**
   * The SOW is (or is not) in this login's listing. The listing shows the newest SOW first, so a just-created SOW is on
   * the first page without filtering; when listed, its SOW Status and BA Name are checked / logged.
   */
  async expectVisibility(who: Who, sowId: string, status: string, visible: boolean, why: string): Promise<void> {
    const p = this.page(who);
    await this.step(`${this.label(who)}: SOW ${sowId} ${visible ? 'is' : 'is NOT'} listed (${why})`, async () => {
      if (!(await p.table().isVisible().catch(() => false))) await p.open();
      await waitForLoadingToFinish(p.page);
      const listed = await p.isListed(sowId);
      expect(listed, `${this.label(who)}: SOW ${sowId} ${visible ? 'should' : 'must not'} be listed - ${why}`).toBe(visible);
      if (!listed) {
        this.s.log.pass(this.role(who), `SOW ${sowId} not listed (${why})`);
        return;
      }
      const row = await p.read(await p.rowFor(sowId));
      const shown = SowPage.cell(row, this.cfg.ui.columns.status) ?? '';
      const baName = SowPage.cell(row, this.cfg.ui.columns.baName) ?? '';
      const rec = this.created[sowId];
      if (rec && who !== 'ops' && rec.createdBy === this.label(who) && !rec.baName) {
        rec.baName = baName;
        this.store(sowId);
      }
      expect(shown, `SOW ${sowId}: SOW Status`).toMatch(new RegExp(status, 'i'));
      this.s.log.pass(this.role(who), `SOW ${sowId} listed (${why}): status ${shown}, BA Name ${baName}`, status, shown);
    });
  }

  /**
   * Negative / edge cases met on the way (shown in the "SOW Negative cases" report): what was tried, what was expected
   * and what the portal did.
   */
  readonly negatives: { area: string; case: string; expected: string; got: string; ok: boolean; sowId?: string }[] = [];

  /** Records one negative case (pass = the portal refused / limited it as expected). */
  neg(area: string, kase: string, expected: string, got: string, ok: boolean, role: SessionRole | 'n/a', sowId?: string): void {
    this.negatives.push({ area, case: kase, expected, got, ok, sowId });
    if (sowId && this.created[sowId] && role !== 'n/a') this.check(sowId, `Negative - ${area}`, kase, expected, got, ok, role);
    else if (ok) this.s.log.pass(role, `Negative - ${area} - ${kase}: ${got}`, expected, got);
    else this.s.log.fail(role, `Negative - ${area} - ${kase}: expected ${expected}, got ${got}`, expected, got);
    expect.soft(ok, `Negative - ${area} - ${kase}: expected ${expected}, got ${got}`).toBe(true);
  }

  async createSow(by: 'ba' | 'ba2' = 'ba', opts: { changeTrailerType?: boolean } = {}): Promise<string> {
    const p = await this.openSow(by);
    const ui = this.cfg.ui;
    const f = this.cfg.fields;
    const v = this.valuesFor(by);
    // SOW IDs already listed for this trailer, so the new one can be told apart when the message carries no ID.
    const before = await this.idsFor(p, v.trailerNumber);
    await this.step('Click Create SOW', async () => {
      await expect(p.createButton(), `"${ui.createButton}" should be available to ${this.label(by)}`).toBeVisible();
      await p.createButton().click();
    });
    // Trailer: SOW_TRAILER_NUMBER=RANDOM (or empty) -> a random trailer of the BA's own list, not used yet in this test;
    // "valid" = the portal saves the SOW with it (otherwise another random trailer is tried).
    const randomTrailer = !v.trailerNumber || /^random$/i.test(v.trailerNumber);
    const tried = new Set<string>();
    // A trailer number the server does not know leaves the Trailer Number search unusable ("No data available", no
    // search box) until the form is reloaded: reload Create SOW and choose the Plant again.
    let resets = 0;
    let tracking: TrackingRead | undefined;
    let driverMobile = '';
    const createNotes: string[] = [];
    // One SOW per run: the BA replaces the Trailer Type the portal suggests for the Trailer Number with another type.
    let suggestedType = '';
    const changeType = async (): Promise<void> => {
      if (!opts.changeTrailerType) return;
      const cap = f.trailerType.caption;
      suggestedType = (await p.fieldText(cap).catch(() => '')).replace(/\s+x\s*$/i, '').trim();
      if (/^select$/i.test(suggestedType)) suggestedType = '';
      const other = await p.chooseRandomBySearch(cap, '', new Set([suggestedType, v.trailerType].filter(Boolean).map((x) => x.toLowerCase()))).catch(() => '');
      if (!other) {
        this.s.log.warn(by, `${cap}: no other type offered for ${v.trailerNumber} - kept ${suggestedType || '(empty)'}`);
        return;
      }
      const sel = (await p.fieldText(cap).catch(() => '')).replace(/\s+x\s*$/i, '').trim();
      v.trailerType = sel && !/^select$/i.test(sel) ? sel : other;
      this.s.log.pass(by, `${cap}: suggested ${suggestedType || '(none)'} for ${v.trailerNumber} -> changed to ${v.trailerType}`, `not ${suggestedType}`, v.trailerType);
    };
    const resetForm = async (): Promise<void> => {
      resets++;
      this.s.log.info(by, 'Trailer search unusable after "No trailers found": reloading the Create SOW form');
      await p.page.reload();
      await waitForLoadingToFinish(p.page);
      if (!(await formBlock(p.page, f.plant.caption).isVisible().catch(() => false))) {
        await p.open();
        await p.createButton().click();
      }
      await expect(formBlock(p.page, f.plant.caption), 'the Create SOW form should open again').toBeVisible({ timeout: 30_000 });
      const plant = await p.setField(f.plant, v.plant);
      this.s.log.pass(by, `${f.plant.caption}: ${plant} (again, after the reload)`);
    };
    const pickRandomTrailer = async (): Promise<void> => {
      await waitForLoadingToFinish(p.page);
      const { trailer: chosen, how } = await this.pickTrailer(p, by, new Set([...tried, ...this.usedTrailers]), resetForm);
      tried.add(chosen.toLowerCase());
      const shown = chosen;
      v.trailerNumber = chosen;
      await waitForLoadingToFinish(p.page);
      this.s.log.pass(by, `${f.trailerNumber.caption}: ${shown} (${how})`, chosen, shown);
      const type = (await p.fieldText(f.trailerType.caption)).replace(/\s+x\s*$/i, '').trim();
      if (type && !/^select$/i.test(type)) {
        v.trailerType = type;
        this.s.log.pass(by, `${f.trailerType.caption}: ${type} (filled from the trailer)`);
      }
      await changeType();
    };
    // Reporting Date + Time Slot: a pickup time not used yet by another SOW of this test (user: 3 SOWs = 3 different
    // pickup times) - today's slots that start after now first, then the next days' slots.
    let schedule = { date: this.form.reportingDate, iso: this.form.reportingIsoDate, slot: v.timeSlot };
    const setSchedule = async (): Promise<void> => {
      await p.setReporting({ ...this.form, reportingDate: schedule.date, reportingIsoDate: schedule.iso });
      this.s.log.pass(by, `Reporting Date: ${schedule.date}`);
      const shownSlot = await p.chooseTimeSlot(f.timeSlot, schedule.slot);
      this.s.log.pass(by, `${f.timeSlot.caption}: ${shownSlot}`, schedule.slot, shownSlot);
    };
    const shownText = async (k: keyof SowConfig['fields']) => {
      const t = await p.fieldText(f[k].caption);
      return /^(select|search.*)?$/i.test(t.trim()) ? '' : t;
    };
    const pick = async (k: keyof SowConfig['fields'], keepFilled = false) => {
      if (keepFilled) {
        const filled = await shownText(k);
        if (filled && (!v[k] || filled.toLowerCase().includes(v[k].toLowerCase()))) {
          this.s.log.pass(by, `${f[k].caption}: ${filled} (filled from the trailer)`);
          if (k === 'trailerType') v.trailerType = filled;
          return;
        }
        if (filled) {
          const chosen = await chooseBySearch(p.page, f[k].caption, v[k]).catch((e: Error) => {
            this.s.log.warn(by, `${f[k].caption}: "${v[k]}" could not be chosen for trailer ${v.trailerNumber} (${e.message.split('\n')[0]}); kept "${filled}" filled by the portal`);
            return '';
          });
          if (chosen) this.s.log.pass(by, `${f[k].caption}: ${chosen} (portal had filled ${filled})`, v[k], chosen);
          else if (k === 'trailerType') v.trailerType = filled;
          return;
        }
      }
      if (f[k].optional && !v[k]) return;
      const shown = await p.setField(f[k], v[k]);
      this.s.log.pass(by, `${f[k].caption}: ${shown}`, v[k], shown);
    };
    // Everything after the trailer (also re-done when the form had to be reloaded).
    const fillRest = async (newSchedule: boolean): Promise<void> => {
      for (const k of ['lane1', 'lane2'] as const) await pick(k);
      if (newSchedule) schedule = await this.nextSchedule(p);
      await setSchedule();
      // QA defect (2026-12-07): Driver is optional on the form, but saving without one fails (HTTP 500
      // '"driverDob" is not allowed to be empty'). Without a configured driver, the first driver of the BA is chosen.
      // Driver: a random driver of the user's list, searched by the last 10 digits of the mobile (SOW_DRIVER = fixed).
      if (driverMobile) {
        const again = await p.searchDriver(f.driver.caption, driverMobile);
        expect(again.chosen, `${f.driver.caption}: ${v.driver} should be chosen again`).toBeTruthy();
      } else if (v.driver) await pick('driver');
      else {
        const d = await this.pickDriver(p, by, new Set());
        if (d) {
          v.driver = d.driver;
          driverMobile = d.mobile;
          this.s.log.pass(by, `${f.driver.caption}: ${d.driver} (${d.how})`);
        } else {
          v.driver = await p.chooseFirst(f.driver.caption);
          this.s.log.warn(by, `Driver: ${v.driver} (first in the list - none of your driver numbers could be chosen)`);
        }
      }
      // GPS Device / SIM Tracking: never touched - the portal fills them from the Trailer Number (empty when it has none).
      await waitForLoadingToFinish(p.page);
    };
    await this.step('Fill the SOW form', async () => {
      await pick('plant');
      if (randomTrailer) await pickRandomTrailer();
      else {
        await pick('trailerNumber');
        await waitForLoadingToFinish(p.page);
        await pick('trailerType', true);
        await changeType();
      }
      await fillRest(!this.fixedSchedule);
    });
    const message = await this.step('Submit the SOW', async () => {
      const submit = p.page.getByRole('button', { name: new RegExp(`^\\s*(${ui.submitButton}|${ui.saveButton}|${ui.createButton})\\s*$`, 'i') }).last();
      let msg = '';
      for (let attempt = 1; attempt <= 6; attempt++) {
        tracking = await this.readTracking(p, by, `${this.label(by)}: Create SOW form`, v.trailerNumber);
        await submit.click();
        await p.confirmIfAsked();
        msg = await p.notification();
        this.s.log.info(by, `Message after submit: ${msg || '(none caught)'}`);
        if (ui.savedToast.test(msg) || this.fixedSchedule) break;
        const why = msg || (await p.formErrors()).join('; ') || 'the form was not saved (no message)';
        await p.dismissNotifications();
        if (/gps device/i.test(why)) {
          // Defect: GPS Device comes from the trailer and may be empty, but the form insists on one. Not worked around.
          createNotes.push(`Trailer ${v.trailerNumber}: the form refused to save with GPS Device "${tracking?.gps || '(empty)'}" - "${why}" (GPS should be optional: filled from the trailer, empty when it has none)`);
          this.s.log.fail(by, `GPS Device required by the form for trailer ${v.trailerNumber} (${why}) - defect: GPS is filled from the trailer and may be empty`);
        }
        if (randomTrailer) {
          // Trailer refused (slot taken for it, or the form does not accept it): another random trailer, same pickup time.
          this.s.log.warn(by, `Trailer ${v.trailerNumber} not accepted (${why}): trying another random trailer`);
          const r0 = resets;
          await pickRandomTrailer();
          if (resets !== r0) await fillRest(false);
        } else if (this.cfg.slotTakenText.test(msg)) {
          schedule = await this.nextSchedule(p);
          this.s.log.info(by, `Slot taken for ${v.trailerNumber}: trying ${schedule.date} ${schedule.slot}`);
          await setSchedule();
        } else break;
      }
      expect(msg, 'the SOW should be saved (top-right confirmation message)').toMatch(ui.savedToast);
      return msg;
    });
    const reporting = { date: schedule.date, slot: schedule.slot };
    this.usedTrailers.add(v.trailerNumber.toLowerCase());
    const id = await this.step(`Capture the SOW ID (${this.label(by)})`, async () => {
      const mm = ui.sowIdPattern.exec(message);
      const fromMessage = mm?.[1] ?? mm?.[0];
      expect(fromMessage, `the confirmation message should carry the SOW ID ("${message}")`).toBeTruthy();
      return fromMessage!;
    });
    if (by === 'ba') this.sowId = id;
    this.idBy[by] = id;
    this.created[id] = {
      sowId: id,
      createdBy: this.label(by),
      baLogin: ((await p.page.locator('.login_user_name').first().innerText().catch(() => '')) || '').replace(/\s+/g, ' ').trim(),
      plant: v.plant,
      trailerNumber: v.trailerNumber,
      trailerType: v.trailerType,
      lane1: v.lane1,
      lane2: v.lane2,
      reportingDate: reporting.date,
      timeSlot: reporting.slot,
      driver: v.driver,
      gpsDevice: tracking?.gps ?? '',
      simTracking: tracking?.sim,
      tracking: tracking ? [tracking] : [],
      notes: createNotes.length ? [...createNotes] : undefined,
      savedMessage: message.replace(/\s*×\s*$/, ''),
      checks: [],
    };
    const r0 = this.created[id];
    if (tracking) this.trackingChecks(id, tracking, this.role(by));
    for (const n of createNotes.filter((x) => /GPS Device/.test(x))) r0.checks.push({ at: `${this.label(by)}: Create SOW form`, field: 'Saved without a GPS Device (trailer has none)', expected: 'saved (GPS Device is optional)', shown: n, ok: false });
    if (opts.changeTrailerType && suggestedType && norm(suggestedType) !== norm(v.trailerType)) {
      r0.suggestedTrailerType = suggestedType;
      r0.notes = [...(r0.notes ?? []), `Trailer Type changed on the Create form: the portal suggested ${suggestedType} for ${v.trailerNumber}, the BA chose ${v.trailerType}`];
      r0.checks.push({ at: `${this.label(by)}: Create SOW form`, field: 'Trailer Type changed from the suggested one', expected: `not ${suggestedType} (suggested for ${v.trailerNumber})`, shown: v.trailerType, ok: true });
    } else if (opts.changeTrailerType) {
      this.created[id].notes = [...(this.created[id].notes ?? []), `Trailer Type could not be changed: the portal offered no other type than ${suggestedType || v.trailerType}`];
    }
    r0.entered = { plant: r0.plant, trailerNumber: r0.trailerNumber, trailerType: r0.trailerType, lane1: r0.lane1, lane2: r0.lane2, reportingDate: r0.reportingDate, timeSlot: r0.timeSlot, driver: r0.driver };
    this.store(id);
    this.note('sowId', `${id} (${this.label(by)})`);
    this.note('createdBy', this.label(by));
    this.note('reporting', `${reporting.date} ${reporting.slot}`);
    this.s.log.pass(by, `SOW ${id} created by ${this.label(by)}`, 'SOW ID', id);
    return id;
  }

  /**
   * Time Slot records of the form that start after the current time (Reporting Date = today); all of them for a later
   * date. Fails when today has no future slot left.
   */
  private async futureSlots(p: SowPage): Promise<string[]> {
    const tz = process.env.APP_TIMEZONE || 'Asia/Kolkata';
    const now = computePickup(new Date(), tz, 0);
    const today = now.isoDate === this.form.reportingIsoDate;
    const [h, m] = now.time24.split(':').map(Number);
    const nowMin = h * 60 + m;
    const all = await p.slotOptions(this.cfg.fields.timeSlot.caption);
    const future = all.filter((t) => !today || (slotMinutes(t)[0] ?? -1) > nowMin);
    expect(future.length, `a Time Slot starting after ${now.time24} on ${this.form.reportingDate} should be offered. Slots: ${all.join(' | ')}`).toBeGreaterThan(0);
    return future;
  }

  /** Pickup times (date|slot) and trailers already given to an SOW in this test. */
  private readonly usedSchedules = new Set<string>();
  private readonly usedTrailers = new Set<string>();
  /** Trailers the portal refused on Update ("Unable to save SOW"). */
  private readonly refusedTrailers = new Set<string>();
  private trailers?: { primary: string[]; backup: string[] };

  /**
   * Trailer numbers given by the user: testData/sow-trailers.txt (list 2, searched first; SOW_TRAILER_FILE to use
   * another file) and testData/sow-trailers-known.txt (list 1, backup). A leading 91 on a 12-digit number is removed
   * (918988888888 -> 8988888888), as the user asked.
   */
  private trailerLists(): { primary: string[]; backup: string[] } {
    if (!this.trailers) {
      const read = (file: string) =>
        fs.existsSync(file)
          ? [...new Set(fs.readFileSync(file, 'utf8').split(/\r?\n/).map((l) => l.trim().toUpperCase()).filter((l) => l && !l.startsWith('#')).map((l) => l.replace(/^91(?=\d{10}$)/, '')))]
          : [];
      const dir = path.join(process.cwd(), 'testData');
      this.trailers = {
        primary: read(process.env.SOW_TRAILER_FILE?.trim() || path.join(dir, 'sow-trailers.txt')),
        backup: read(process.env.SOW_TRAILER_BACKUP_FILE?.trim() || path.join(dir, 'sow-trailers-known.txt')),
      };
    }
    return this.trailers;
  }

  /**
   * A random EXISTING trailer (user rules 2026-12-07; the dropdown only searches with 4+ typed characters): up to 5
   * random numbers of the user's list 2 (91 removed), then up to 5 of list 1, then a random 4-character prefix of
   * list 1 (e.g. MH15) and a random hit. A number the server does not know breaks the search, so `reset` reloads the form.
   */
  private async pickTrailer(p: SowPage, who: Who | SessionRole, skip: Set<string>, reset: () => Promise<void>): Promise<{ trailer: string; how: string }> {
    const caption = this.cfg.fields.trailerNumber.caption;
    const role = (who === 'ba' || who === 'ba2' || who === 'ops' ? this.role(who) : who) as SessionRole;
    const shuffle = <T>(a: T[]) => [...a].sort(() => Math.random() - 0.5);
    const { primary, backup } = this.trailerLists();
    const misses: string[] = [];
    const tryTerm = async (term: string): Promise<string> => {
      const r = await p.searchTrailer(caption, term, skip);
      if (!r.chosen) {
        misses.push(`${term} (${r.message})`);
        if (r.broken) await reset();
      }
      return r.chosen;
    };
    const fresh = (l: string[]) => shuffle(l.filter((x) => !skip.has(x.toLowerCase())));
    for (const [list, name] of [[primary, 'your trailer list'], [backup, 'the backup trailer list']] as const) {
      for (const t of fresh(list).slice(0, 8)) {
        const got = await tryTerm(t);
        if (got) {
          if (misses.length) this.s.log.info(role, `Trailer Number not found for this BA: ${misses.join(', ')}`);
          return { trailer: got, how: `random from ${name}, searched "${t}"` };
        }
      }
    }
    this.s.log.info(role, `Trailer Number: none of ${misses.length} numbers found for this BA (${misses.join(', ')}) - searching a random 4-character prefix`);
    const known = [...primary, ...backup].filter((x) => /^[A-Z]/.test(x));
    const prefixes = shuffle([...new Set((known.length ? known : ['MH12', 'MH15', 'MH09', 'KA05', 'RJ14', 'TN05']).map((x) => x.slice(0, 4)))]);
    for (const pre of prefixes.slice(0, 15)) {
      const got = await tryTerm(pre);
      if (got) return { trailer: got, how: `random hit of the 4-character search "${pre}"` };
    }
    throw new Error(`no trailer found: ${misses.join(', ')}`);
  }

  private drivers?: string[];

  /** Driver mobile numbers given by the user (testData/sow-drivers.txt): the last 10 digits (a leading 91 is ignored). */
  private driverList(): string[] {
    if (!this.drivers) {
      const file = process.env.SOW_DRIVER_FILE?.trim() || path.join(process.cwd(), 'testData', 'sow-drivers.txt');
      this.drivers = fs.existsSync(file)
        ? [...new Set(fs.readFileSync(file, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).map((l) => l.replace(/\D/g, '').slice(-10)).filter((l) => l.length === 10))]
        : [];
    }
    return this.drivers;
  }

  /**
   * A random driver of the user's list (user rule 2026-12-07): the last 10 digits of a random number are typed in the
   * Driver search; a driver without a Date of Birth is skipped (the portal cannot save it). Up to 10 numbers are tried.
   * Returns the driver as listed ("name - mobile") and the 10 digits searched, or null when none could be chosen.
   */
  private async pickDriver(p: SowPage, who: Who, skipMobiles: Set<string>): Promise<{ driver: string; mobile: string; how: string } | null> {
    const caption = this.cfg.fields.driver.caption;
    const misses: string[] = [];
    for (const m of [...this.driverList()].filter((x) => !skipMobiles.has(x)).sort(() => Math.random() - 0.5).slice(0, 10)) {
      const r = await p.searchDriver(caption, m);
      if (r.chosen) {
        const shown = (await p.fieldText(caption)).replace(/\s+x\s*$/i, '').trim();
        expect(shown.replace(/\D/g, '').slice(-10), `${caption}: the driver with mobile ${m} should be selected (shown "${shown}")`).toBe(m);
        if (misses.length) this.s.log.info(this.role(who), `Driver numbers skipped: ${misses.join('; ')}`);
        return { driver: r.chosen, mobile: m, how: `random from your driver list, searched "${m}" - ${r.message}` };
      }
      misses.push(`${m}: ${r.message}`);
    }
    this.s.log.warn(this.role(who), `No driver of your list could be chosen: ${misses.join('; ')}`);
    return null;
  }

  /**
   * GPS Device / SIM Tracking (user rule 2026-12-11): filled by the portal from the Trailer Number, empty when the
   * trailer has none, and NOT editable on Create / Edit (BA) or Update and Approve (Operations Manager). Only read.
   */
  private async readTracking(p: SowPage, who: Who, at: string, trailer: string): Promise<TrackingRead> {
    const t = await p.trackingState(this.cfg.fields.gpsDevice.caption);
    const r: TrackingRead = { at, trailer, gps: t.gpsShown ? t.gps : '(field not shown)', sim: t.sim, gpsEditable: t.gpsEditable, simEditable: t.simEditable };
    this.s.log.info(this.role(who), `${at}: trailer ${trailer} -> GPS Device "${r.gps || '(empty)'}" (${r.gpsEditable ? 'EDITABLE' : 'read-only'}), SIM Tracking ${r.sim} (${r.simEditable ? 'EDITABLE' : 'read-only'})`);
    return r;
  }

  /** Report checks of one GPS / SIM read: value shown, and neither field editable. `expectGps` = value it must keep. */
  private trackingChecks(sowId: string, t: TrackingRead, role: SessionRole, expectGps?: string): void {
    const gpsCap = this.cfg.fields.gpsDevice.caption;
    const simCap = this.cfg.simTrackingCheckbox;
    const shownGps = t.gps || '(empty - no GPS for this trailer)';
    if (expectGps === undefined) this.check(sowId, t.at, `${gpsCap} (from Trailer ${t.trailer})`, 'filled from the trailer (empty when it has none)', shownGps, true, role);
    else this.check(sowId, t.at, `${gpsCap} (from Trailer ${t.trailer})`, expectGps || '(empty - no GPS for this trailer)', shownGps, norm(expectGps) === norm(t.gps), role);
    this.check(sowId, t.at, `${simCap} (from Trailer ${t.trailer})`, 'filled from the trailer', t.sim, true, role);
    this.check(sowId, t.at, `${gpsCap} not editable`, 'read-only', t.gpsEditable ? 'EDITABLE' : 'read-only', !t.gpsEditable || t.gps === '(field not shown)', role);
    this.check(sowId, t.at, `${simCap} not editable`, 'read-only', t.simEditable ? 'EDITABLE' : t.sim === 'not shown' ? 'not shown' : 'read-only', !t.simEditable, role);
  }

  /**
   * The next pickup time not used yet in this test: today's slots that start after the current time, then the slots of
   * the following days (all of them). Logged when it is not today.
   */
  private async nextSchedule(p: SowPage, avoidDate?: string): Promise<{ date: string; iso: string; slot: string }> {
    const tz = process.env.APP_TIMEZONE || 'Asia/Kolkata';
    const now = computePickup(new Date(), tz, 0);
    const [h, m] = now.time24.split(':').map(Number);
    const nowMin = h * 60 + m;
    const all = await p.slotOptions(this.cfg.fields.timeSlot.caption);
    for (let day = 0; day < 7; day++) {
      const d = computePickup(new Date(), tz, this.leadMinutes + day * 24 * 60);
      const today = d.isoDate === now.isoDate;
      if (avoidDate && d.date === avoidDate) continue; // a move to ANOTHER date was asked for (Operations Manager update)
      const slot = all.find((t) => (!today || (slotMinutes(t)[0] ?? -1) > nowMin) && !this.usedSchedules.has(`${d.isoDate}|${t}`));
      if (slot) {
        this.usedSchedules.add(`${d.isoDate}|${slot}`);
        if (!today) this.s.log.info('n/a', `No unused future slot left today (${now.time24}): pickup time ${d.date} ${slot}`);
        return { date: d.date, iso: d.isoDate, slot };
      }
    }
    throw new Error(`no unused Time Slot in the next 7 days (slots: ${all.join(' | ')})`);
  }

  /** SOWs created in this test, by SOW ID (the details entered, stored after Save). */
  readonly created: Record<string, SowRecord> = {};

  /** Logs a validation of the SOW (pass / fail) and keeps it in its stored record for the report. */
  check(sowId: string, at: string, field: string, expected: string, shown: string, ok: boolean, role: SessionRole): void {
    const rec = this.created[sowId];
    rec?.checks.push({ at, field, expected, shown, ok });
    if (ok) this.s.log.pass(role, `${at} - SOW ${sowId} ${field}: ${shown}`, expected, shown);
    else this.s.log.fail(role, `${at} - SOW ${sowId} ${field}: expected ${expected}, shown ${shown}`, expected, shown);
    if (rec) this.store(sowId);
  }

  /**
   * Registers a SOW created outside the Create form (I2679 bulk upload), so every check and Operations Manager action
   * of this flow can run on it. Nothing else changes for SOWs created with the form.
   */
  adopt(rec: SowRecord): void {
    this.created[rec.sowId] = rec;
    this.store(rec.sowId);
  }

  /** Writes the SOW's details to sow-<id>.json and attaches it to the report (replaced when it changes). */
  private store(sowId: string): void {
    const info = test.info();
    const file = info.outputPath(`sow-${sowId}.json`);
    fs.writeFileSync(file, JSON.stringify(this.created[sowId], null, 2));
    if (!info.attachments.some((a) => a.path === file)) info.attachments.push({ name: `SOW ${sowId} details`, path: file, contentType: 'application/json' });
  }

  /**
   * The listing row of the SOW shows every detail stored at creation: Plant, Lane 1 / Zone 1, Lane 2 / Zone 2,
   * Reporting Date & Slot, Trailer Type, Trailer Number, BA Name and the status. Every column is checked and logged;
   * the step fails once, listing all differences.
   */
  async expectDetails(who: Who, sowId: string, status: string | RegExp = this.cfg.ui.status.pending): Promise<void> {
    const rec = this.created[sowId];
    expect(rec, `SOW ${sowId} details should have been stored when it was created`).toBeTruthy();
    const p = this.page(who);
    const c = this.cfg.ui.columns;
    await this.step(`${this.label(who)}: SOW ${sowId} shows every detail entered by ${rec.createdBy}`, async () => {
      if (!(await p.table().isVisible().catch(() => false))) await p.open();
      await p.rowFor(sowId);
      const shownStatus = await this.waitForStatus(who, sowId, status); // the status can change late: refresh until it does (or time out)
      if (shownStatus) {
        rec.status = shownStatus; // the status really shown (the per-SOW result compares it with the expected one)
        this.store(sowId);
      }
      const row = await p.read(await p.rowFor(sowId));
      const lane1 = split(rec.lane1);
      const lane2 = split(rec.lane2);
      const [d, m, y] = rec.reportingDate.split('/');
      const checks: [string, string, (shown: string) => boolean][] = [
        [c.plant, rec.plant, (x) => norm(x).includes(norm(split(rec.plant).name))],
        [c.lane1, lane1.name, (x) => norm(x) === norm(lane1.name)],
        [c.lane2, lane2.name, (x) => norm(x) === norm(lane2.name)],
        [c.reportingDateTime, `${d}-${m}-${y} ${rec.timeSlot}`, (x) => x.includes(`${d}-${m}-${y}`) && sameSlot(x, rec.timeSlot)],
        [c.trailerType, rec.trailerType, (x) => norm(x) === norm(rec.trailerType)],
        [c.trailerNumber, rec.trailerNumber, (x) => norm(x) === norm(rec.trailerNumber)],
        [c.status, statusLabel(status), (x) => (typeof status === 'string' ? norm(x) === norm(status) : status.test(x))],
      ];
      if (lane1.bracket) checks.splice(2, 0, [c.zone1, lane1.bracket, (x) => norm(x) === norm(lane1.bracket)]);
      if (lane2.bracket) checks.push([c.zone2, lane2.bracket, (x) => norm(x) === norm(lane2.bracket)]);
      if (rec.baName) checks.push([c.baName, rec.baName, (x) => norm(x) === norm(rec.baName!)]);
      const wrong: string[] = [];
      for (const [col, want, ok] of checks) {
        const shown = SowPage.cell(row, col);
        const good = shown !== undefined && ok(shown);
        this.check(sowId, `${this.label(who)}: SOW List`, col, want, shown ?? '(column missing)', good, this.role(who));
        if (!good) wrong.push(`${col}: expected "${want}", shown "${shown ?? '(column missing)'}"`);
      }
      if (rec.remarks) {
        // Rejection reason: the cell may cut it short, its title holds the full text. Spaces are compared collapsed.
        const cell = (await p.rowFor(sowId)).locator('td.mat-column-remarks, td[class*="remarks"]').first();
        const full = ((await cell.getAttribute('title').catch(() => null)) ?? (await cell.innerText().catch(() => ''))).trim();
        const same = (x: string) => x.replace(/\s+/g, ' ').trim() === rec.remarks!.replace(/\s+/g, ' ').trim();
        const want = `rejection reason (${rec.remarks.length} characters)`;
        const good = same(full);
        this.check(sowId, `${this.label(who)}: SOW List`, c.remarks, want, `${full.length} characters, ${good ? 'same text' : 'DIFFERENT text'}`, good, this.role(who));
        if (!good) wrong.push(`${c.remarks}: the rejection reason is not shown in full`);
      }
      expect.soft(wrong, `SOW ${sowId} in the ${this.label(who)} listing should show the details entered by ${rec.createdBy}`).toEqual([]);
    });
  }

  // ---------------- Operations Manager (Outbound): Reject / Approve / Edit and Approve (QA screens, 2026-12-07) ----------------

  /** BA Name expected for a BA login (user: varagirinaveen = Durga Logistics, naveenvaragiri = Shri Balaji Roadways). */
  baNameOf(rec: SowRecord): string {
    return (rec.createdBy === this.label('ba2') ? this.cfg.baNames.ba2 : this.cfg.baNames.ba) || rec.baName || '';
  }

  /** Status badge of the SOW row: its text, its CSS class and its colour (Green / Red / Orange / Other). */
  private async statusBadge(p: SowPage, sowId: string): Promise<{ text: string; colour: string; css: string }> {
    const badge = (await p.rowFor(sowId)).locator('.sow-status').first();
    return badge.evaluate((e) => {
      const m = getComputedStyle(e).color.match(/\d+/g)?.map(Number) ?? [0, 0, 0];
      const [r, g, b] = m;
      const colour = g > r + 30 && g >= b ? 'Green' : r > g + 120 && r > b ? 'Red' : r > 180 && g > 90 && b < 60 ? 'Orange' : 'Other';
      return { text: (e.textContent ?? '').trim(), colour, css: `${e.className} (color ${getComputedStyle(e).color})` };
    });
  }

  /**
   * Waits for the SOW Status of a row to match `want`. QA can take a while to change the status after an action (user
   * 2026-12-08: Rejected shows late), so the listing is reloaded every 10 s until it does, up to SOW_STATUS_WAIT_SEC
   * (default 120 s). Returns the status last shown; it does not fail by itself.
   */
  async waitForStatus(who: Who, sowId: string, want: string | RegExp): Promise<string> {
    const p = this.page(who);
    const ok = (t: string) => (typeof want === 'string' ? sowStatusMatches(want, t) : want.test(t));
    const until = Date.now() + Number(process.env.SOW_STATUS_WAIT_SEC ?? 120) * 1000;
    let shown = '';
    for (let round = 0; ; round++) {
      const pollEnd = Math.min(Date.now() + 10_000, until);
      do {
        shown = (await this.statusBadge(p, sowId).catch(() => ({ text: '' }))).text;
        if (ok(shown)) {
          if (round > 0) this.s.log.info(this.role(who), `SOW ${sowId}: status "${shown}" shown after ${round} refresh(es)`);
          return shown;
        }
        await p.page.waitForTimeout(1_000);
      } while (Date.now() < pollEnd);
      if (Date.now() >= until) {
        this.s.log.warn(this.role(who), `SOW ${sowId}: status still "${shown || '(not read)'}" after ${round} refresh(es), expected ${want}`);
        return shown;
      }
      await p.page.reload({ waitUntil: 'domcontentloaded' }).catch(() => undefined);
      await waitForLoadingToFinish(p.page);
      await p.open();
    }
  }

  private async expectStatus(who: Who, sowId: string, want: RegExp, colour: string): Promise<void> {
    const p = this.page(who);
    const text = await this.waitForStatus(who, sowId, want);
    this.check(sowId, `${this.label(who)}: SOW List`, 'SOW Status', String(want), text || '(not read)', want.test(text), this.role(who));
    expect.soft(text, `SOW ${sowId}: SOW Status should become ${want}`).toMatch(want);
    const st = await this.statusBadge(p, sowId);
    this.check(sowId, `${this.label(who)}: SOW List`, 'SOW Status colour', `${colour}`, `${st.text} in ${st.colour} (${st.css})`, st.colour === colour, this.role(who));
    expect.soft(st.colour, `SOW ${sowId}: "${st.text}" should be shown in ${colour} (${st.css})`).toBe(colour);
  }

  private async expectToast(who: Who, want: RegExp, what: string, sowId?: string): Promise<string> {
    const p = this.page(who);
    const msg = (await p.notification(20_000)).replace(/\s*×\s*$/, '');
    if (sowId) this.check(sowId, `${this.label(who)}: ${what}`, 'Confirmation message (top right)', toastLabel(want, sowId), msg || '(none)', want.test(msg), this.role(who));
    else this.s.log.info(this.role(who), `Message: ${msg || '(none caught)'}`);
    expect(msg, `${what}: the top-right confirmation message`).toMatch(want);
    await p.dismissNotifications();
    return msg;
  }

  /** Reject from the listing (X): checks every detail in the "Reject SOW" popup, enters the reason, Reject SOW. */
  async omReject(sowId: string, reason: string): Promise<void> {
    const rec = this.created[sowId];
    const p = this.page('ops');
    const ui = this.cfg.ui;
    this.expectOutcome(sowId, 'Rejected', 'Rejected');
    await this.step(`${this.label('ops')}: reject SOW ${sowId} (created by ${rec.createdBy})`, async () => {
      await p.open();
      await (await p.rowFor(sowId)).locator('button[title="Reject"]').click();
      const dlg = p.page.getByRole('dialog').filter({ has: p.page.getByRole('heading', { name: ui.rejectDialogTitle }) });
      await expect(dlg, `the "${ui.rejectDialogTitle}" popup should open`).toBeVisible();
      const [d, m, y] = rec.reportingDate.split('/');
      const shown = async (label: string) => ((await dlg.locator('p').filter({ hasText: new RegExp(`^\\s*${label}:`) }).first().innerText()).replace(new RegExp(`^\\s*${label}:\\s*`), '').trim());
      const checks: [string, string, (x: string) => boolean][] = [
        ['SOW ID', sowId, (x) => x === sowId],
        ['Plant', rec.plant, (x) => norm(x).includes(norm(split(rec.plant).name))],
        ['Trailer Number', rec.trailerNumber, (x) => norm(x) === norm(rec.trailerNumber)],
        ['Lane 1', split(rec.lane1).name, (x) => norm(x) === norm(split(rec.lane1).name)],
        ['Lane 2', split(rec.lane2).name, (x) => norm(x) === norm(split(rec.lane2).name)],
        ['Reporting', `${d}-${m}-${y} ${rec.timeSlot}`, (x) => x.includes(`${d}-${m}-${y}`) && sameSlot(x, rec.timeSlot)],
        ['BA Name', this.baNameOf(rec), (x) => norm(x) === norm(this.baNameOf(rec))],
      ];
      const wrong: string[] = [];
      for (const [label, want, ok] of checks) {
        const got = await shown(label).catch(() => '(not shown)');
        this.check(sowId, 'Operations Manager (Outbound): Reject SOW popup', label, want, got, ok(got), 'operationsManager');
        if (!ok(got)) wrong.push(`${label}: expected "${want}", shown "${got}"`);
      }
      expect.soft(wrong, `the "${ui.rejectDialogTitle}" popup should show the details of SOW ${sowId}`).toEqual([]);
      const box = dlg.getByRole('textbox');
      await box.fill(reason);
      await expect(dlg.getByText(new RegExp(`^\\s*${reason.length}\\s*/\\s*500\\s*$`)), `the counter should show ${reason.length} / 500`).toBeVisible();
      this.check(sowId, 'Operations Manager (Outbound): Reject SOW popup', `${ui.rejectReasonCaption} counter`, `${reason.length} / 500`, `${reason.length} / 500`, true, 'operationsManager');
      await dlg.getByRole('button', { name: ui.rejectSubmitButton, exact: true }).click();
      const rejMsg = await this.expectToast('ops', ui.rejectedToast, 'Reject SOW', sowId);
      rec.action = 'Rejected by the Operations Manager';
      rec.actionMessage = rejMsg;
      rec.remarks = reason;
      await this.expectStatus('ops', sowId, /^rejected$/i, 'Red');
      const remarks = (await p.rowFor(sowId)).locator('td.mat-column-remarks, td[class*="remarks"]').first();
      const full = ((await remarks.getAttribute('title')) ?? (await remarks.innerText())).trim();
      this.check(sowId, 'Operations Manager (Outbound): SOW List', 'Remarks (rejection reason)', `${reason.length} characters entered`, `${full.length} characters${full === reason ? ', same text' : ', DIFFERENT text'}`, full === reason, 'operationsManager');
      expect.soft(full, `SOW ${sowId}: the Remarks column should show the rejection reason`).toBe(reason);
    });
    rec.status = 'Rejected';
    rec.remarks = reason;
    this.store(sowId);
  }

  /** Approve from the listing (tick): "Approve SOW?" popup names the SOW and its trailer; Yes, approve. */
  async omApprove(sowId: string): Promise<void> {
    const rec = this.created[sowId];
    const p = this.page('ops');
    const ui = this.cfg.ui;
    this.expectOutcome(sowId, 'Approved', 'Approved');
    await this.step(`${this.label('ops')}: approve SOW ${sowId} (created by ${rec.createdBy})`, async () => {
      await p.open();
      await (await p.rowFor(sowId)).locator('button[title="Approve"]').click();
      const dlg = p.page.getByRole('dialog', { name: ui.approveDialogTitle });
      await expect(dlg, `the "${ui.approveDialogTitle}" popup should open`).toBeVisible();
      const text = `SOW ${sowId} (${rec.trailerNumber}) will be approved.`;
      const said = ((await dlg.innerText()).match(/SOW .*will be approved\./i)?.[0] ?? (await dlg.innerText())).replace(/\s+/g, ' ').trim();
      this.check(sowId, 'Operations Manager (Outbound): Approve SOW? popup', 'Message (SOW ID and Trailer Number)', text, said, said.includes(text), 'operationsManager');
      await expect.soft(dlg, `the popup should say "${text}"`).toContainText(text);
      await dlg.getByRole('button', { name: ui.approveConfirmButton }).click();
      const apMsg = await this.expectToast('ops', ui.approvedToast, 'Approve SOW', sowId);
      rec.action = 'Approved by the Operations Manager';
      rec.actionMessage = apMsg;
      await this.expectStatus('ops', sowId, /^approved$/i, 'Green');
    });
    rec.status = 'Approved';
    this.store(sowId);
  }

  /**
   * Edit (pencil) as the Operations Manager. The form must show the BA's data (Plant locked). Then EVERY editable field
   * is changed (user rule 2026-12-07): Trailer Number (another random existing trailer, found by a state code; Trailer Type
   * follows it), Lane 1, Lane 2, Reporting Date, Time Slot and Driver. Update -> confirmation naming the SOW, status
   * Updated and Approved (green). Every change is stored as old -> new for the report and the checks.
   */
  /**
   * Edit and Delete icons of the SOW's row: enabled while Pending (BA: both; Operations Manager: Edit), disabled (or not
   * shown) once the SOW is Approved, Rejected or Updated and Approved - for the BA and the Operations Manager.
   */
  async expectRowActions(who: Who, sowId: string, enabled: boolean): Promise<void> {
    const p = this.page(who);
    const ui = this.cfg.ui;
    const actions = enabled && who === 'ops' ? [ui.editAction] : [ui.editAction, ui.deleteAction];
    await this.step(`${this.label(who)}: SOW ${sowId} - ${actions.join(' and ')} icon(s) ${enabled ? 'enabled' : 'disabled'}`, async () => {
      if (!(await p.table().isVisible().catch(() => false))) await p.open();
      const row = await p.rowFor(sowId);
      const wrong: string[] = [];
      for (const a of actions) {
        const shownAtAll = await p.action(row, a).isVisible().catch(() => false);
        const en = await p.actionEnabled(row, a);
        const shown = !shownAtAll ? 'not shown' : en ? 'enabled' : 'disabled';
        const ok = enabled ? en : !en;
        this.check(sowId, `${this.label(who)}: SOW List - row icons`, `${a} icon`, enabled ? 'enabled' : 'disabled (or not shown)', shown, ok, this.role(who));
        if (!ok) wrong.push(`${a}: ${shown}`);
      }
      expect.soft(wrong, `SOW ${sowId}: ${actions.join(' / ')} should be ${enabled ? 'enabled' : 'disabled'} for ${this.label(who)}`).toEqual([]);
    });
  }

  /**
   * The BA edits its own Pending SOW: the form shows the data entered, Lane 1, Lane 2, Reporting Date and Time Slot are
   * changed, Update -> "SOW details saved/updated successfully", the SOW stays Pending. Created -> modified is kept
   * (rec.baChanges / rec.baModified) and every later check expects the MODIFIED data.
   */
  async baEdit(by: 'ba' | 'ba2', sowId: string): Promise<void> {
    const rec = this.created[sowId];
    const p = this.page(by);
    const ui = this.cfg.ui;
    const f = this.cfg.fields;
    const role = this.role(by);
    const who = this.label(by);
    const shown = async (caption: string) => (await p.fieldText(caption)).replace(/\s+x\s*$/i, '').trim();
    await this.step(`${who}: open Edit for own SOW ${sowId}; the form shows the data entered`, async () => {
      await p.open();
      await (await p.rowFor(sowId)).locator('button[title="Edit"]').click();
      await expect(p.page, 'the Edit SOW page should open').toHaveURL(new RegExp(`/sow/list/edit/${sowId}(?:[/?#]|$)`));
      await expect(formBlock(p.page, f.lane1.caption).locator('.dropdown-btn'), 'the Edit SOW form should be filled').not.toHaveText(/^\s*select\s*$/i, { timeout: 30_000 });
      const checks: [string, string, (x: string) => boolean][] = [
        [f.plant.caption, rec.plant, (x) => norm(x).includes(norm(split(rec.plant).name))],
        [f.trailerNumber.caption, rec.trailerNumber, (x) => norm(x) === norm(rec.trailerNumber)],
        [f.lane1.caption, split(rec.lane1).name, (x) => norm(x) === norm(split(rec.lane1).name)],
        [f.lane2.caption, split(rec.lane2).name, (x) => norm(x) === norm(split(rec.lane2).name)],
        [this.cfg.reportingDateCaption, rec.reportingDate, (x) => x === rec.reportingDate],
        [f.timeSlot.caption, rec.timeSlot, (x) => sameSlot(x, rec.timeSlot) || norm(x) === norm(rec.timeSlot)],
      ];
      for (const [caption, want, ok] of checks) {
        const got = await shown(caption).catch(() => '(not shown)');
        this.check(sowId, `${who}: Edit SOW form (before the change)`, caption, want, got, ok(got), role);
      }
      const t = await this.readTracking(p, by, `${who}: Edit SOW form`, rec.trailerNumber);
      rec.tracking = [...(rec.tracking ?? []), t];
      this.trackingChecks(sowId, t, role, rec.gpsDevice);
    });
    const old = { lane1: rec.lane1, lane2: rec.lane2, reportingDate: rec.reportingDate, timeSlot: rec.timeSlot };
    const now = { ...old };
    const schedule = async () => {
      for (let i = 0; i < 40; i++) {
        const s = await this.nextSchedule(p);
        if (s.date !== old.reportingDate || !sameSlot(s.slot, old.timeSlot)) {
          await p.setReporting({ ...this.form, reportingDate: s.date, reportingIsoDate: s.iso });
          await p.chooseTimeSlot(f.timeSlot, s.slot);
          now.reportingDate = s.date;
          now.timeSlot = s.slot;
          return;
        }
      }
      throw new Error('no other free Reporting Date / Time Slot');
    };
    await this.step(`${who}: change Lane 1, Lane 2, Reporting Date and Time Slot of SOW ${sowId}`, async () => {
      const other = async (caption: string, avoid: string[]) => {
        const pick = await p.chooseRandomBySearch(caption, '', new Set(avoid.filter(Boolean).flatMap((x) => [x.toLowerCase(), split(x).name.toLowerCase()])));
        expect(pick, `${caption}: another lane should be offered`).toBeTruthy();
        return pick;
      };
      now.lane1 = await other(f.lane1.caption, [old.lane1, old.lane2]);
      now.lane2 = await other(f.lane2.caption, [now.lane1, old.lane2]);
      await schedule();
      this.s.log.pass(role, `SOW ${sowId}: Lane 1 ${old.lane1} -> ${now.lane1}; Lane 2 ${old.lane2} -> ${now.lane2}; ${old.reportingDate} ${old.timeSlot} -> ${now.reportingDate} ${now.timeSlot}`);
    });
    await this.step(`${who}: Update SOW ${sowId} (it stays Pending)`, async () => {
      const button = p.page.getByRole('button', { name: ui.updateButton, exact: true });
      const want = new RegExp(`${ui.savedToast.source}.*SOW ID\\s*:?-?\\s*${sowId}\\b`, 'i');
      let msg = '';
      for (let attempt = 1; attempt <= 5; attempt++) {
        await button.click();
        await p.confirmIfAsked();
        msg = (await p.notification(20_000)).replace(/\s*×\s*$/, '');
        if (want.test(msg)) break;
        const errs = (await p.formErrors().catch(() => [] as string[])).join('; ');
        await p.dismissNotifications();
        if (/gps device/i.test(errs)) {
          // Defect: GPS Device is filled from the trailer (may be empty) and must not be asked for. Not worked around.
          this.check(sowId, `${who}: Update SOW`, 'Saved without a GPS Device (trailer has none)', 'saved (GPS Device is optional)', errs, false, role);
          break;
        }
        if (this.cfg.slotTakenText.test(msg)) {
          this.s.log.warn(role, `Update refused (${msg}): another Reporting Time`);
          await schedule();
          continue;
        }
        break;
      }
      this.check(sowId, `${who}: Update SOW`, 'Confirmation message (top right)', toastLabel(want, sowId), msg || '(none)', want.test(msg), role);
      expect(msg, `${who}: Update SOW - the top-right confirmation message`).toMatch(want);
      await p.dismissNotifications();
    });
    const label: Record<keyof typeof old, string> = { lane1: f.lane1.caption, lane2: f.lane2.caption, reportingDate: this.cfg.reportingDateCaption, timeSlot: f.timeSlot.caption };
    rec.baChanges = (Object.keys(old) as (keyof typeof old)[]).map((k) => ({ field: label[k], before: old[k], after: now[k] }));
    Object.assign(rec, now);
    rec.baModified = { plant: rec.plant, trailerNumber: rec.trailerNumber, trailerType: rec.trailerType, lane1: rec.lane1, lane2: rec.lane2, reportingDate: rec.reportingDate, timeSlot: rec.timeSlot, driver: rec.driver };
    rec.notes = [...(rec.notes ?? []), `Modified by ${who} before the Operations Manager's action: ${rec.baChanges.map((c) => `${c.field} ${c.before} -> ${c.after}`).join('; ')}`];
    this.store(sowId);
    await this.step(`${who}: SOW ${sowId} still Pending after the BA's change`, async () => {
      if (!/\/sow\/list\/?$/.test(new URL(p.page.url()).pathname)) await p.open();
      const st = await this.waitForStatus(by, sowId, ui.status.pending);
      this.check(sowId, `${who}: SOW List (after the BA's change)`, 'SOW Status', ui.status.pending, st || '(not read)', sowStatusMatches(ui.status.pending, st), role);
    });
  }

  /**
   * Negative cases of the Reject SOW popup on a Pending SOW: empty reason, spaces only, typing past 500 characters and
   * pasting 600 characters. Expected: never rejected; the reason limited to 500 (counter "500 / 500"). The popup is then
   * closed and the SOW must still be Pending. Returns false if the portal rejected it anyway (then the normal Reject is
   * skipped and the SOW is recorded as rejected with that reason).
   */
  async omRejectNegatives(sowId: string): Promise<boolean> {
    const p = this.page('ops');
    const ui = this.cfg.ui;
    const area = 'Reject SOW popup (Operations Manager)';
    let rejectedWith: string | undefined;
    await this.step(`${this.label('ops')}: Reject SOW ${sowId} - negative cases (empty, spaces only, more than 500 characters)`, async () => {
      await p.open();
      const dlg = p.page.getByRole('dialog').filter({ has: p.page.getByRole('heading', { name: ui.rejectDialogTitle }) });
      const open = async () => {
        if (await dlg.isVisible().catch(() => false)) return;
        await (await p.rowFor(sowId)).locator('button[title="Reject"]').click();
        await expect(dlg, `the "${ui.rejectDialogTitle}" popup should open`).toBeVisible();
      };
      const box = dlg.getByRole('textbox');
      const counter = async () => ((await dlg.getByText(/^\s*\d+\s*\/\s*\d+\s*$/).first().innerText({ timeout: 2_000 }).catch(() => '')) || '(no counter)').trim();
      const submit = async (value: string): Promise<string> => {
        const btn = dlg.getByRole('button', { name: ui.rejectSubmitButton, exact: true });
        if (!(await btn.isEnabled().catch(() => false))) return 'Reject SOW button disabled';
        await btn.click();
        const msg = (await p.notification(8_000)).replace(/\s*×\s*$/, '');
        if (ui.rejectedToast.test(msg)) {
          rejectedWith = value;
          return `SOW REJECTED ("${msg}")`;
        }
        const errs = (await dlg.locator('mat-error, .invalid-feedback, .error-message, .text-danger, .field-error').filter({ visible: true }).allInnerTexts().catch(() => [] as string[])).map((t) => t.trim()).filter(Boolean);
        await p.dismissNotifications().catch(() => undefined);
        return `not rejected${msg ? `, message "${msg}"` : ''}${errs.length ? `, error "${errs.join('; ')}"` : ''}${(await dlg.isVisible().catch(() => false)) ? ', popup still open' : ''}`;
      };
      const text = (n: number) => {
        let t = 'Negative I2679 limit check ';
        while (t.length < n) t += 'abcdefghij'.charAt(t.length % 10);
        return t.slice(0, n);
      };
      // 1 + 2: empty / spaces only
      for (const [kase, value] of [['Reason empty', ''], ['Reason only spaces (5)', '     ']] as const) {
        if (rejectedWith !== undefined) break;
        await open();
        await box.fill(value);
        const got = await submit(value);
        this.neg(area, kase, 'not rejected (button disabled or "reason required")', got, rejectedWith === undefined, 'operationsManager', sowId);
      }
      // 3 + 4: more than 500 characters, typed and pasted
      for (const [kase, how] of [['Typing past 500 characters (495 + 12 typed = 507)', 'type'], ['Pasting 600 characters', 'paste']] as const) {
        if (rejectedWith !== undefined) break;
        await open();
        if (how === 'type') {
          await box.fill(text(495));
          await box.pressSequentially('ABCDEFGHIJKL', { delay: 20 });
        } else await box.fill(text(600));
        const kept = (await box.inputValue()).length;
        const c = await counter();
        const limited = kept <= 500;
        let got = `${kept} characters kept, counter "${c}"`;
        if (!limited) got += ` -> Reject SOW: ${await submit(await box.inputValue())}`;
        this.neg(area, kase, 'at most 500 characters kept (counter 500 / 500), never rejected with more', got, limited && rejectedWith === undefined, 'operationsManager', sowId);
      }
      if (rejectedWith === undefined) {
        // close without rejecting; the SOW stays Pending
        const close = dlg.getByRole('button', { name: /^\s*(cancel|close|no)\s*$/i }).first();
        if (await close.isVisible().catch(() => false)) await close.click();
        else await p.page.keyboard.press('Escape');
        await expect(dlg).toBeHidden({ timeout: 10_000 }).catch(() => undefined);
        const st = await this.waitForStatus('ops', sowId, ui.status.pending);
        this.neg(area, 'Popup closed without rejecting', `SOW still ${ui.status.pending}`, st || '(not read)', sowStatusMatches(ui.status.pending, st), 'operationsManager', sowId);
      }
    });
    if (rejectedWith !== undefined) {
      const rec = this.created[sowId];
      this.expectOutcome(sowId, 'Rejected', 'Rejected');
      rec.status = 'Rejected';
      rec.remarks = rejectedWith;
      rec.action = 'Rejected by the Operations Manager (by a NEGATIVE case - the portal accepted it)';
      this.store(sowId);
      return false;
    }
    return true;
  }

  /**
   * Opens the Edit address of a SOW directly (/sow/list/edit/<id>) when the login must not edit it (Approved / Rejected
   * / Updated and Approved, or another BA's SOW). Expected: blocked - redirected, or no usable Update button. Nothing is
   * saved: Update is never clicked.
   */
  async expectEditBlocked(who: Who, sowId: string, why: string): Promise<void> {
    const p = this.page(who);
    const ui = this.cfg.ui;
    await this.step(`${this.label(who)}: open the Edit address of SOW ${sowId} directly (${why}) - must be blocked`, async () => {
      const url = new URL(`/sow/list/edit/${sowId}`, p.page.url()).toString();
      await p.page.goto(url, { waitUntil: 'domcontentloaded' });
      await waitForLoadingToFinish(p.page);
      await p.page.waitForTimeout(3_000);
      const msg = (await p.notification(2_000)).replace(/\s*×\s*$/, '');
      const path = new URL(p.page.url()).pathname;
      const onEdit = /\/sow\/list\/edit\//.test(path);
      const update = p.page.getByRole('button', { name: new RegExp(`^\\s*(${ui.updateButton}|${ui.saveButton})\\s*$`, 'i') }).first();
      const visible = onEdit && (await update.isVisible().catch(() => false));
      const enabled = visible && (await update.isEnabled().catch(() => false));
      const lane = onEdit ? ((await formBlock(p.page, this.cfg.fields.lane1.caption).locator('.dropdown-btn').innerText({ timeout: 2_000 }).catch(() => '')).replace(/\s+/g, ' ').trim()) : '';
      const got = !onEdit
        ? `redirected to ${path}`
        : enabled
          ? `Edit form opened${lane && !/^select$/i.test(lane) ? ` with the SOW data (Lane 1 ${lane})` : ''}, Update button ENABLED`
          : visible
            ? 'Edit form opened, Update button disabled'
            : `Edit page opened, no Update button${lane && !/^select$/i.test(lane) ? ` (Lane 1 ${lane})` : ''}`;
      this.neg(`Edit by direct address (${this.label(who)})`, `SOW ${sowId} - ${why}`, 'blocked (redirected / not editable / message)', `${got}${msg ? `, message "${msg}"` : ''}`, !enabled, this.role(who), this.created[sowId] ? sowId : undefined);
      await p.dismissNotifications().catch(() => undefined);
      await p.open();
    });
  }

  /** Writes the negative cases as a report table ("SOW Negative cases report"). */
  async attachNegatives(extra: { area: string; case: string; expected: string; got: string; ok: boolean }[] = []): Promise<void> {
    const all = [...this.negatives, ...extra];
    if (!all.length) return;
    const report = {
      kind: 'negative',
      title: 'SOW negative cases - what was tried and what the portal / API did',
      rules: ['PASS = the portal / API refused or limited the action as expected; FAIL = it was accepted (defect).'],
      sections: [
        {
          title: 'Negative cases',
          login: 'BA 1, BA 2, Operations Manager (Outbound), getDetails API',
          period: new Date().toISOString().slice(0, 10),
          month: '',
          tables: [
            {
              title: 'Negative cases',
              columns: ['Area', 'Case', 'SOW', 'Expected', 'What we got'],
              rows: all.map((n) => ({ cells: [n.area, n.case, (n as { sowId?: string }).sowId ?? '-', n.expected, n.got], ok: n.ok, why: n.ok ? undefined : `${n.area} - ${n.case}: ${n.got}` })),
            },
          ],
        },
      ],
    };
    const file = test.info().outputPath('sow-negative-report.json');
    fs.writeFileSync(file, JSON.stringify(report, null, 2));
    await test.info().attach('SOW Negative cases report', { path: file, contentType: 'application/json' });
  }

  async omEditAndApprove(sowId: string, newLane2: string): Promise<void> {
    const rec = this.created[sowId];
    const p = this.page('ops');
    const ui = this.cfg.ui;
    const f = this.cfg.fields;
    const role = 'operationsManager' as const;
    this.expectOutcome(sowId, 'Updated and Approved', 'Updated and Approved');
    const shown = async (caption: string) => (await p.fieldText(caption)).replace(/\s+x\s*$/i, '').trim();
    await this.step(`${this.label('ops')}: open Edit for SOW ${sowId} (created by ${rec.createdBy}); the form shows the BA's data`, async () => {
      await p.open();
      await (await p.rowFor(sowId)).locator('button[title="Edit"]').click();
      await expect(p.page, 'the Edit SOW page should open').toHaveURL(new RegExp(`/sow/list/edit/${sowId}(?:[/?#]|$)`));
      await expect(formBlock(p.page, f.lane1.caption).locator('.dropdown-btn'), 'the Edit SOW form should be filled').not.toHaveText(/^\s*select\s*$/i, { timeout: 30_000 });
      const checks: [string, string, (x: string) => boolean][] = [
        [f.plant.caption, rec.plant, (x) => norm(x).includes(norm(split(rec.plant).name))],
        [f.trailerNumber.caption, rec.trailerNumber, (x) => norm(x) === norm(rec.trailerNumber)],
        [f.trailerType.caption, rec.trailerType, (x) => norm(x) === norm(rec.trailerType)],
        [f.lane1.caption, split(rec.lane1).name, (x) => norm(x) === norm(split(rec.lane1).name)],
        [f.lane2.caption, split(rec.lane2).name, (x) => norm(x) === norm(split(rec.lane2).name)],
        [this.cfg.reportingDateCaption, rec.reportingDate, (x) => x === rec.reportingDate],
        [f.timeSlot.caption, rec.timeSlot, (x) => sameSlot(x, rec.timeSlot) || norm(x) === norm(rec.timeSlot)],
        [f.driver.caption, rec.driver, (x) => norm(x) === norm(rec.driver)],
      ];
      const wrong: string[] = [];
      for (const [caption, want, ok] of checks) {
        const got = await shown(caption).catch(() => '(not shown)');
        this.check(sowId, 'Operations Manager (Outbound): Edit SOW form (before the change)', caption, want, got, ok(got), role);
        if (!ok(got)) wrong.push(`${caption}: expected "${want}", shown "${got}"`);
      }
      if (await formBlock(p.page, f.plant.caption).count()) {
        const locked = await p.fieldLocked(f.plant.caption);
        this.check(sowId, 'Operations Manager (Outbound): Edit SOW form (before the change)', `${f.plant.caption} locked`, 'Not editable', locked ? 'Not editable' : 'Editable', locked, role);
      }
      expect.soft(wrong, `the Edit SOW form should show the data entered by ${rec.createdBy}`).toEqual([]);
    });

    // Old values, kept for the comparison (old -> new).
    const old = { trailerNumber: rec.trailerNumber, trailerType: rec.trailerType, lane1: rec.lane1, lane2: rec.lane2, reportingDate: rec.reportingDate, timeSlot: rec.timeSlot, driver: rec.driver };
    const now = { ...old };
    let schedule = { date: rec.reportingDate, iso: '', slot: rec.timeSlot };
    const setSchedule = async () => {
      await p.setReporting({ ...this.form, reportingDate: schedule.date, reportingIsoDate: schedule.iso });
      const s = await p.chooseTimeSlot(f.timeSlot, schedule.slot);
      now.reportingDate = schedule.date;
      now.timeSlot = schedule.slot;
      this.s.log.pass(role, `Reporting Date: ${old.reportingDate} -> ${schedule.date}; ${f.timeSlot.caption}: ${old.timeSlot} -> ${s}`);
    };
    const newSchedule = async () => {
      // A pickup time not used by another SOW of this test, on ANOTHER date than the BA entered. The dates are searched
      // directly (a run late in the day, with the 3-hour lead, has dozens of free slots on the SOW's own date first).
      schedule = await this.nextSchedule(p, old.reportingDate);
    };
    // The trailer search becomes unusable after "No trailers found": reload the Edit page (the SOW as saved).
    let editResets = 0;
    const resetEdit = async (): Promise<void> => {
      editResets++;
      this.s.log.info(role, 'Trailer search unusable after "No trailers found": reloading the Edit SOW page');
      await p.page.reload();
      await waitForLoadingToFinish(p.page);
      await expect(formBlock(p.page, f.lane1.caption).locator('.dropdown-btn'), 'the Edit SOW form should be filled again').not.toHaveText(/^\s*select\s*$/i, { timeout: 30_000 });
    };
    let newDriverMobile = '';
    let omTracking: TrackingRead | undefined;
    // After a reload: the lanes, pickup time and driver already chosen are set again.
    const reapply = async (): Promise<void> => {
      await p.setField({ ...f.lane1 }, now.lane1);
      await p.setField({ ...f.lane2 }, now.lane2);
      await setSchedule();
      if (now.driver !== old.driver && newDriverMobile) await p.searchDriver(f.driver.caption, newDriverMobile);
      this.s.log.info(role, 'Lane 1, Lane 2, Reporting Date, Time Slot and Driver set again after the reload');
    };
    const newTrailer = async () => {
      const skip = new Set([old.trailerNumber.toLowerCase(), now.trailerNumber.toLowerCase(), ...this.usedTrailers, ...this.refusedTrailers]);
      const { trailer: t, how } = await this.pickTrailer(p, role, skip, resetEdit);
      await waitForLoadingToFinish(p.page);
      now.trailerNumber = t;
      const type = await shown(f.trailerType.caption).catch(() => '');
      if (type && !/^select$/i.test(type)) now.trailerType = type;
      // User rule: the Trailer Type is changed too - a random type other than the BA's and the one the trailer brings.
      const otherType = await p.chooseRandomBySearch(f.trailerType.caption, '', new Set([old.trailerType, now.trailerType].filter(Boolean).map((x) => x.toLowerCase()))).catch(() => '');
      if (otherType) {
        const sel = await shown(f.trailerType.caption).catch(() => '');
        expect(sel, `${f.trailerType.caption}: the chosen type should stay selected`).not.toMatch(/^(select)?$/i);
        this.s.log.pass(role, `${f.trailerType.caption}: ${now.trailerType} (from the trailer) -> ${otherType} (random other type)`);
        now.trailerType = otherType;
      } else this.s.log.warn(role, `${f.trailerType.caption}: no other type offered - kept ${now.trailerType}`);
      this.s.log.pass(role, `${f.trailerNumber.caption}: ${old.trailerNumber} -> ${t} (${how}); ${f.trailerType.caption}: ${old.trailerType} -> ${now.trailerType}`);
      omTracking = await this.readTracking(p, 'ops', `${this.label('ops')}: Edit SOW form (new trailer)`, t);
    };

    await this.step(`${this.label('ops')}: change every editable field of SOW ${sowId} (Plant is locked)`, async () => {
      await newTrailer();
      // Lane 1: SOW_LANE1_EDIT, else a random other lane of the list. Lane 2: SOW_LANE2_EDIT, else a random other lane.
      const otherLane = async (caption: string, wanted: string, current: string, avoid: string[]) => {
        if (wanted && norm(split(wanted).name) !== norm(split(current).name)) return p.setField({ ...f.lane1, caption }, wanted).then(() => wanted);
        const pick = await p.chooseRandomBySearch(caption, '', new Set([current, ...avoid].filter(Boolean).flatMap((x) => [x.toLowerCase(), split(x).name.toLowerCase()])));
        expect(pick, `${caption}: another lane should be offered`).toBeTruthy();
        const sel = await shown(caption);
        expect(sel, `${caption}: the chosen lane should stay selected`).not.toMatch(/^(select)?$/i);
        return pick;
      };
      now.lane1 = await otherLane(f.lane1.caption, process.env.SOW_LANE1_EDIT?.trim() || '', old.lane1, [old.lane2, newLane2]);
      this.s.log.pass(role, `${f.lane1.caption}: ${old.lane1} -> ${now.lane1}`);
      now.lane2 = await otherLane(f.lane2.caption, newLane2, old.lane2, [now.lane1]);
      this.s.log.pass(role, `${f.lane2.caption}: ${old.lane2} -> ${now.lane2}`);
      await newSchedule();
      await setSchedule();
      // Driver: another random driver of the user's list (searched by the last 10 digits, Date of Birth required).
      const d = await this.pickDriver(p, 'ops', new Set([old.driver.replace(/\D/g, '').slice(-10)]));
      if (d) {
        now.driver = d.driver;
        newDriverMobile = d.mobile;
        this.s.log.pass(role, `${f.driver.caption}: ${old.driver} -> ${d.driver} (${d.how})`);
      } else this.s.log.warn(role, `${f.driver.caption}: no other driver could be chosen - kept ${old.driver}`);
      await waitForLoadingToFinish(p.page);
    });

    await this.step(`${this.label('ops')}: Update SOW ${sowId} and check its status`, async () => {
      const updateApprove = p.page.getByRole('button', { name: ui.updateAndApproveButton });
      const update = p.page.getByRole('button', { name: ui.updateButton, exact: true });
      const button = (await updateApprove.isVisible().catch(() => false)) ? updateApprove : update;
      const want = new RegExp(`${ui.savedToast.source}.*SOW ID\\s*:?-?\\s*${sowId}\\b`, 'i');
      const triedDrivers = new Set<string>([old.driver.replace(/\D/g, '').slice(-10)]);
      for (let attempt = 1; attempt <= 8; attempt++) {
        this.s.log.info(role, `Clicking "${(await button.innerText()).trim()}"`);
        // The server's own answer to the update (the toast only says "Unable to save SOW").
        const apiAnswer = p.page
          .waitForResponse((r) => /\/api\/sow\//i.test(r.url()) && !/\/(get|dashboard)/i.test(r.url()) && r.request().method() !== 'GET', { timeout: 25_000 })
          .catch(() => null);
        await button.click();
        await p.confirmIfAsked();
        const msg = (await p.notification(20_000)).replace(/\s*×\s*$/, '');
        const api = await Promise.race([apiAnswer, new Promise<null>((r) => setTimeout(() => r(null), 3_000))]);
        const apiText = api ? `${api.request().method()} ${new URL(api.url()).pathname} -> ${api.status()} ${(await api.text().catch(() => '')).slice(0, 300)}` : '';
        if (apiText) this.s.log.info(role, `Server answer to Update: ${apiText}`);
        if (want.test(msg) || attempt === 8) {
          this.check(sowId, 'Operations Manager (Outbound): Update SOW', 'Confirmation message (top right)', toastLabel(want, sowId), msg || '(none)', want.test(msg), role);
          expect(msg, 'Update SOW: the top-right confirmation message').toMatch(want);
          rec.action = 'Updated by the Operations Manager';
          rec.actionMessage = msg;
          await p.dismissNotifications();
          break;
        }
        const errs = (await p.formErrors().catch(() => [] as string[])).join('; ');
        await test.info().attach(`SOW ${sowId} update not saved (attempt ${attempt})`, { body: await p.page.screenshot({ fullPage: true }), contentType: 'image/png' }).catch(() => undefined);
        await p.dismissNotifications();
        if (/gps device/i.test(errs)) {
          // Defect: GPS Device comes from the trailer and may be empty, but the form insists on one. Not worked around:
          // noted, and another trailer is tried.
          const note = `Update: trailer ${now.trailerNumber} refused - "${errs}" with GPS Device "${omTracking?.gps || '(empty)'}" (GPS should be optional: filled from the trailer)`;
          rec.notes = [...(rec.notes ?? []), note];
          this.check(sowId, `${this.label('ops')}: Update SOW`, `Saved without a GPS Device (trailer ${now.trailerNumber} has none)`, 'saved (GPS Device is optional)', errs, false, role);
          this.refusedTrailers.add(now.trailerNumber.toLowerCase());
          const r0 = editResets;
          await newTrailer();
          if (editResets !== r0) await reapply();
          continue;
        }
        if (/driverDob/i.test(apiText)) {
          // QA defect: a driver without a Date of Birth cannot be saved (HTTP 500 "driverDob" is not allowed to be empty).
          triedDrivers.add(now.driver.replace(/\D/g, '').slice(-10));
          const nd = await this.pickDriver(p, 'ops', triedDrivers);
          if (nd) newDriverMobile = nd.mobile;
          const next = nd?.driver ?? '';
          const note = `Driver ${now.driver} has no Date of Birth: the portal refuses to save it (HTTP 500 "driverDob" is not allowed to be empty)`;
          rec.notes = [...(rec.notes ?? []), note];
          if (next) {
            this.s.log.warn(role, `${note} - trying driver ${next}`);
            now.driver = next;
          } else {
            await p.setField({ ...f.driver }, old.driver);
            now.driver = old.driver;
            rec.notes.push(`No other driver could be saved: Driver kept as ${old.driver}`);
            this.s.log.warn(role, `${note} - no other driver left, Driver kept as ${old.driver}`);
          }
          continue;
        }
        expect(errs, `the Edit SOW form should have no errors after the changes`).toBe('');
        this.s.log.warn(role, `Update not saved (${msg || 'no message'}${errs ? `; form says: ${errs}` : ''}${apiText ? `; server: ${apiText}` : ''}): ${this.cfg.slotTakenText.test(msg) ? 'another pickup time' : 'another trailer'}`);
        if (this.cfg.slotTakenText.test(msg)) {
          await newSchedule();
          await setSchedule();
        } else {
          this.refusedTrailers.add(now.trailerNumber.toLowerCase());
          const r0 = editResets;
          await newTrailer();
          if (editResets !== r0) await reapply();
        }
      }
      this.usedTrailers.add(now.trailerNumber.toLowerCase());
      // Old -> new, kept with the SOW; from here the listing / preview / BA checks expect the NEW values.
      const label: Record<keyof typeof old, string> = {
        trailerNumber: f.trailerNumber.caption, trailerType: f.trailerType.caption, lane1: f.lane1.caption, lane2: f.lane2.caption,
        reportingDate: this.cfg.reportingDateCaption, timeSlot: f.timeSlot.caption, driver: f.driver.caption,
      };
      rec.changes = (Object.keys(old) as (keyof typeof old)[]).map((k) => ({ field: label[k], before: old[k], after: now[k] }));
      if (omTracking) {
        // GPS Device / SIM Tracking follow the new trailer (read from the form, never chosen).
        rec.changes.push({ field: `${f.gpsDevice.caption} (from the trailer)`, before: rec.gpsDevice || '(empty)', after: omTracking.gps || '(empty)' });
        rec.changes.push({ field: `${this.cfg.simTrackingCheckbox} (from the trailer)`, before: rec.simTracking ?? '-', after: omTracking.sim });
        rec.tracking = [...(rec.tracking ?? []), omTracking];
        this.trackingChecks(sowId, omTracking, role);
        rec.gpsDevice = omTracking.gps;
        rec.simTracking = omTracking.sim;
      }
      Object.assign(rec, now);
      this.store(sowId);
      for (const c of rec.changes) this.s.log[c.before === c.after ? 'warn' : 'pass'](role, `Change ${c.field}: ${c.before} -> ${c.after}${c.before === c.after ? ' (NOT changed)' : ''}`);

      if (!/\/sow\/list\/?$/.test(new URL(p.page.url()).pathname)) await p.open();
      // Status after Update must be exactly "Updated and Approved" in green (QA fixed 2026-12-08; before it showed "Approved").
      // Soft so the Preview/History validations that follow still run if it regresses.
      await this.expectStatus('ops', sowId, ui.editedApprovedStatus, 'Green'); // reloads until "Updated and Approved" shows (or times out)
      const st = await this.statusBadge(p, sowId);
      this.check(sowId, 'Operations Manager (Outbound): SOW List (after the change)', 'SOW Status after Update', 'Updated and Approved', st.text, ui.editedApprovedStatus.test(st.text), role);
      expect.soft(st.text, `SOW ${sowId}: status after the Operations Manager's Update should be "Updated and Approved"`).toMatch(ui.editedApprovedStatus);
      rec.status = st.text;
      this.store(sowId);
    });
  }

  /**
   * SOW Preview (eye button): the details show the SOW's CURRENT data, and for an updated SOW the History lists every
   * change with its old and new value (Field / Before / After), compared with the changes the test made.
   */
  async expectPreview(who: Who, sowId: string): Promise<void> {
    const rec = this.created[sowId];
    const p = this.page(who);
    const at = `${this.label(who)}: SOW Preview`;
    await this.step(`${this.label(who)}: SOW ${sowId} preview (View) shows the current data${rec.changes?.length ? ' and every change, old -> new' : ''}`, async () => {
      if (!(await p.table().isVisible().catch(() => false))) await p.open();
      await (await p.rowFor(sowId)).locator('button[title="View"]').click();
      const dlg = p.page.getByRole('dialog').filter({ hasText: /SOW Preview/i }).last();
      await expect(dlg, 'the SOW Preview popup should open').toBeVisible();
      await expect(dlg, 'the SOW Preview should be filled').toContainText(new RegExp(`SOW ID:\\s*${sowId}(?!\\d)`), { timeout: 15_000 });
      const text = (await dlg.innerText()).replace(/\r/g, '');
      // Each detail is a <p><strong>Label:</strong> value</p>.
      const pairs = await dlg.locator('p:has(strong)').evaluateAll((ps) =>
        ps.map((el) => {
          const label = (el.querySelector('strong')?.textContent ?? '').replace(/:\s*$/, '').trim();
          const all = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
          return [label, all.slice(all.indexOf(':') + 1).trim()] as [string, string];
        }),
      );
      const value = (label: string) => pairs.find(([l]) => l.toLowerCase() === label.toLowerCase())?.[1] ?? '(not shown)';
      const [dName, dMobile] = rec.driver.split(/\s+-\s+/);
      const wrong: string[] = [];
      const rows: [string, string, (x: string) => boolean][] = [
        ['SOW ID', sowId, (x) => x === sowId],
        // The final status the scenario must reach (Rejected / Approved / Updated and Approved), else the one listed.
        ['Status', rec.expectedStatus ?? rec.status ?? 'Pending', (x) => sowStatusMatches(rec.expectedStatus ?? rec.status ?? 'Pending', x)],
        ['Plant', rec.plant, (x) => norm(x).includes(norm(split(rec.plant).name))],
        ['BA Name', this.baNameOf(rec), (x) => norm(x) === norm(this.baNameOf(rec))],
        ['Lane 1', rec.lane1, (x) => norm(x).includes(norm(split(rec.lane1).name))],
        ['Lane 2', rec.lane2, (x) => norm(x).includes(norm(split(rec.lane2).name))],
        ['Reporting Date', rec.reportingDate, (x) => sameDate(x, rec.reportingDate)],
        ['Time Slot', rec.timeSlot, (x) => sameSlot(x, rec.timeSlot)],
        ['Trailer Number', rec.trailerNumber, (x) => norm(x) === norm(rec.trailerNumber)],
        ['Trailer Type', rec.trailerType, (x) => norm(x) === norm(rec.trailerType)],
        ['Driver Name', dName, (x) => norm(x) === norm(dName)],
      ];
      const ten = (t: string) => t.replace(/\D/g, '').slice(-10);
      if (dMobile) rows.push(['Mobile Number', dMobile, (x) => ten(x) === ten(dMobile)]);
      for (const [label, want, ok] of rows) {
        const got = value(label);
        this.check(sowId, at, label, want, got, ok(got), this.role(who));
        if (!ok(got)) wrong.push(`${label}: expected "${want}", shown "${got}"`);
      }
      const allChanges = [...(rec.baChanges ?? []), ...(rec.changes ?? [])];
      if (allChanges.length) {
        const hist = await dlg.locator('table tr').evaluateAll((trs) => trs.map((tr) => Array.from(tr.querySelectorAll('td')).map((td) => (td.textContent ?? '').replace(/\s+/g, ' ').trim())).filter((c) => c.length >= 3));
        this.s.log.info(this.role(who), `History rows: ${hist.map((h) => `${h[0]}: ${h[1]} -> ${h[2]}`).join(' | ') || '(none)'}`);
        const same = (field: string, want: string, got: string) =>
          /date/i.test(field) ? sameDate(got, want) : /slot/i.test(field) ? sameSlot(got, want) || norm(got) === norm(want) : !!got && (norm(got).includes(norm(split(want).name)) || norm(want).includes(norm(got)));
        // Time Slot in the History: one "Time Slot" row ("9:00 PM - 9:30 PM", QA from 2026-12-08), or the older layout
        // of two rows, Start Time and End Time (hh:mm:ss). Either is accepted.
        const hm = (t: string) => {
          const m = /(\d{1,2}):(\d{2})/.exec(t);
          return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
        };
        const near = (a: number, b: number) => Math.abs(a - b) <= 1 || Math.abs(a - b) >= 1439;
        for (const c of allChanges.filter((x) => x.before !== x.after && /slot/i.test(x.field))) {
          // Several Time Slot rows when the BA edited and then the Operations Manager updated: use the matching one.
          const slots = hist.filter((h) => /time\s*slot/i.test(h[0]));
          const one = slots.find((h) => sameSlot(h[1], c.before) && sameSlot(h[2], c.after)) ?? slots[0];
          const st = hist.find((h) => /start\s*time/i.test(h[0]));
          const en = hist.find((h) => /end\s*time/i.test(h[0]));
          const [b0, b1] = slotMinutes(c.before);
          const [a0, a1] = slotMinutes(c.after);
          const ok = one
            ? sameSlot(one[1], c.before) && sameSlot(one[2], c.after)
            : !!st && !!en && near(hm(st[1]), b0) && near(hm(en[1]), b1) && near(hm(st[2]), a0) && near(hm(en[2]), a1);
          const got = one ? `${one[1]} -> ${one[2]}` : st && en ? `${st[1]}-${en[1]} -> ${st[2]}-${en[2]} (Start Time / End Time)` : '(not in the History)';
          this.check(sowId, `${at} - History (old -> new)`, c.field, `${c.before} -> ${c.after}`, got, ok, this.role(who));
          if (!ok) wrong.push(`History ${c.field}: expected "${c.before} -> ${c.after}", shown "${got}"`);
        }
        for (const c of allChanges.filter((x) => x.before !== x.after && !/slot/i.test(x.field))) {
          const key = norm(c.field).split(' ')[0];
          const row = hist.find((h) => norm(h[0]).includes(key) && same(c.field, c.before, h[1]) && same(c.field, c.after, h[2])) ?? hist.find((h) => norm(h[0]) === norm(c.field));
          const ids = !!row && /^\d+$/.test(row[1]) && /^\d+$/.test(row[2]) && !/^\d+$/.test(c.after);
          const got = row ? `${row[1]} -> ${row[2]}${ids ? ' (internal IDs shown, not names)' : ''}` : '(not in the History)';
          const ok = !!row && same(c.field, c.before, row[1]) && same(c.field, c.after, row[2]);
          this.check(sowId, `${at} - History (old -> new)`, c.field, `${c.before} -> ${c.after}`, got, ok, this.role(who));
          if (!ok) wrong.push(`History ${c.field}: expected "${c.before} -> ${c.after}", shown "${got}"`);
        }
        if (rec.changes?.length) {
          const updated = /updated and approved/i.test(text);
          this.check(sowId, `${at} - History (old -> new)`, 'History entry', 'Updated and approved by the Operations Manager', updated ? 'Updated and approved' : '(no such entry)', updated, this.role(who));
          if (!updated) wrong.push('History: no "Updated and approved" entry');
        }
      }
      // Rejected SOW: the rejection reason the Operations Manager entered (all of it, spaces compared collapsed).
      if (rec.remarks) {
        const flat = (t: string) => t.replace(/\s+/g, ' ').trim();
        const labelled = pairs.find(([l]) => /remark|reason/i.test(l))?.[1];
        const shown = labelled ?? (flat(text).includes(flat(rec.remarks)) ? flat(rec.remarks) : '(not shown)');
        const good = flat(shown) === flat(rec.remarks);
        this.check(sowId, at, 'Rejection reason', `${rec.remarks.length} characters entered by the Operations Manager`, good ? `${shown.length} characters, same text` : shown === '(not shown)' ? '(not shown)' : `${shown.length} characters, DIFFERENT text`, good, this.role(who));
        if (!good) wrong.push('Rejection reason: not shown in full in the SOW Preview');
      }
      // Rejected / Approved SOW: the Operations Manager's action is recorded in the History, when the Preview has one.
      if (!rec.changes?.length && rec.expectedStatus && /^(rejected|approved)$/i.test(rec.expectedStatus)) {
        const hasHistory = (await dlg.locator('table tr').count()) > 0 || /history/i.test(text);
        if (hasHistory) {
          const word = rec.expectedStatus.toLowerCase();
          // Only the History part (the details above it also say "Status: Rejected / Approved").
          const at0 = text.search(/history/i);
          const hist = at0 >= 0 ? text.slice(at0) : (await dlg.locator('table').allInnerTexts()).join(' ');
          const found = new RegExp(`\\b${word}\\b`, 'i').test(hist);
          this.check(sowId, `${at} - History`, 'History entry', `${rec.expectedStatus} by the Operations Manager`, found ? rec.expectedStatus : '(no such entry)', found, this.role(who));
          if (!found) wrong.push(`History: no "${rec.expectedStatus}" entry`);
        } else {
          this.s.log.info(this.role(who), `SOW ${sowId}: the SOW Preview shows no History section`);
        }
      }
      await dlg.getByRole('button', { name: /^\s*close\s*$/i }).last().click().catch(() => p.page.keyboard.press('Escape'));
      await expect(dlg).toBeHidden({ timeout: 10_000 }).catch(() => undefined);
      // Soft: every difference is listed in the report, and the remaining checks (the BA's view) still run.
      expect.soft(wrong, `SOW ${sowId}: the SOW Preview should show the current data and the changes`).toEqual([]);
    });
  }

  /** Records the scenario run on an SOW and the status it must end with (stored now, so a failed step still shows FAILED). */
  private expectOutcome(sowId: string, scenario: string, expectedStatus: string): void {
    const rec = this.created[sowId];
    rec.scenario = scenario;
    rec.expectedStatus = expectedStatus;
    this.store(sowId);
  }

  /** One line per SOW: "SOW <n> (<id>) = <scenario> = PASS | FAILED" (PASS = final status as expected and no failed validation). */
  results(): string[] {
    return Object.values(this.created).map((r, i) => {
      const failed = r.checks.filter((c) => !c.ok);
      const statusOk = !r.expectedStatus || sowStatusMatches(r.expectedStatus, r.status ?? 'Pending');
      const ok = statusOk && failed.length === 0;
      const why = ok ? '' : ` (${!statusOk ? `status shown "${r.status ?? 'Pending'}", expected "${r.expectedStatus}"` : `${failed.length} failed validation(s): ${failed.map((c) => c.field).join(', ')}`})`;
      return `SOW ${i + 1} (ID ${r.sowId}, ${r.createdBy}) = planned: ${r.scenario ?? 'Created'}, status shown: ${r.status ?? 'Pending'} = ${ok ? 'PASS' : 'FAILED'}${why}`;
    });
  }

  /**
   * Runs one SOW step and keeps the test going if it breaks (user 2026-12-08: a failure on the rejected SOW must not
   * skip the Approve / Edit flows or the BA validations). The error is recorded as a failed check on that SOW and as
   * a soft failure (so the test still ends FAILED), then the page is brought back to the SOW list.
   */
  async continueAfter(who: Who, sowId: string, what: string, run: () => Promise<void>): Promise<boolean> {
    try {
      await run();
      return true;
    } catch (e) {
      const msg = (e instanceof Error ? e.message : String(e)).split('\n').find((l) => l.trim())?.trim() ?? 'error';
      if (this.created[sowId]) this.check(sowId, `${this.label(who)}: ${what}`, 'Step completed', 'completed', `stopped: ${msg}`, false, this.role(who));
      this.s.log.fail(this.role(who), `SOW ${sowId}: "${what}" stopped (${msg}); continuing with the next step`);
      expect.soft(msg, `SOW ${sowId}: ${what} should complete`).toBe('');
      const p = this.page(who);
      await p.page.keyboard.press('Escape').catch(() => undefined);
      await p.page.reload({ waitUntil: 'domcontentloaded' }).catch(() => undefined);
      await waitForLoadingToFinish(p.page).catch(() => undefined);
      await p.open().catch(() => undefined);
      return false;
    }
  }

  /** Writes the per-SOW results to the execution log (the report shows them as a table). */
  logResults(): void {
    for (const line of this.results()) this.s.log[/= PASS/.test(line) ? 'pass' : 'fail']('operationsManager', line);
  }

  /** SOW IDs of the listed rows that mention the given text (e.g. the trailer number). */
  async idsFor(p: SowPage, text: string): Promise<string[]> {
    if (!(await p.table().isVisible().catch(() => false))) return [];
    const rows = p.table().locator('tbody tr, [role="row"], mat-row').filter({ hasText: text });
    const out: string[] = [];
    for (const row of await rows.all()) {
      const r = await p.read(row);
      const id = SowPage.cell(r, this.cfg.ui.columns.sowId)?.trim();
      if (id) out.push(id);
    }
    return out;
  }

  // ---------------- listing checks ----------------

  /** Finds the SOW under the status filter and checks the row (status, and any expected column values). */
  async expectListed(who: Who, status: string, expected: Partial<Record<keyof SowConfig['ui']['columns'], string>> = {}): Promise<SowRow> {
    const p = this.page(who);
    return this.step(`${this.label(who)}: SOW ${this.sowId} is listed as ${status}`, async () => {
      await p.filterStatus(status);
      const row = await p.read(await p.rowFor(this.sowId));
      const shownStatus = SowPage.cell(row, this.cfg.ui.columns.status);
      if (shownStatus !== undefined) expect(shownStatus, 'SOW Status column').toMatch(new RegExp(status, 'i'));
      for (const [k, want] of Object.entries(expected)) {
        const got = SowPage.cell(row, this.cfg.ui.columns[k as keyof SowConfig['ui']['columns']]);
        expect(got, `column "${this.cfg.ui.columns[k as keyof SowConfig['ui']['columns']]}" should be shown`).toBeDefined();
        expect(got!.toLowerCase(), `column "${this.cfg.ui.columns[k as keyof SowConfig['ui']['columns']]}"`).toContain(want.toLowerCase());
      }
      this.s.log.pass(this.role(who), `SOW ${this.sowId} listed as ${status}`, status, shownStatus ?? '(status from the filter)');
      return row;
    });
  }

  /** BA Edit / Delete availability on the SOW row (BRD 4.3). */
  async expectBaActions(enabled: boolean): Promise<void> {
    const p = this.page('ba');
    await this.step(`BA: Edit and Delete are ${enabled ? 'available' : 'NOT available'} for SOW ${this.sowId}`, async () => {
      const row = await p.rowFor(this.sowId);
      for (const a of [this.cfg.ui.editAction, this.cfg.ui.deleteAction]) {
        expect(await p.actionEnabled(row, a), `BA "${a}" should be ${enabled ? 'enabled' : 'disabled or hidden'}`).toBe(enabled);
      }
      this.s.log.pass('ba', `Edit / Delete ${enabled ? 'enabled' : 'disabled'} as expected`);
    });
  }

  /** The listing's filters: BA has Lane 1, Lane 2, Reporting Date and Time, Plant and NO BA filter; Operations also has BA. */
  async expectFilters(who: Who): Promise<void> {
    const p = this.page(who);
    const wanted = who === 'ba' ? this.cfg.ui.baFilters : this.cfg.ui.opsFilters;
    await this.step(`${this.label(who)}: listing filters ${wanted.join(', ')}${who === 'ba' ? ' (no BA filter)' : ''}`, async () => {
      const missing: string[] = [];
      for (const f of wanted) if (!(await p.hasFilter(f))) missing.push(f);
      expect(missing, `filters missing for ${this.label(who)}`).toEqual([]);
      if (who === 'ba') expect(await p.hasFilter(this.cfg.ui.baFilterCaption), 'BA login must not have a BA filter').toBe(false);
      this.s.log.pass(this.role(who), `Filters present: ${wanted.join(', ')}`);
    });
  }

  async expectNoCreate(who: Who): Promise<void> {
    const p = this.page(who);
    await this.step(`${this.label(who)}: no "${this.cfg.ui.createButton}" option`, async () => {
      await expect(p.createButton(), `${this.label(who)} must not be able to create an SOW`).toBeHidden();
    });
  }

  // ---------------- Operations / BA edit ----------------

  /**
   * Opens Edit on the SOW, checks the form is pre-filled with the BA's data and (Operations) that Plant is locked, changes
   * Lane 2, then Save (status stays Pending) or Save & Approve (status becomes Approved).
   */
  async edit(who: Who, finish: 'save' | 'saveAndApprove'): Promise<string> {
    const p = this.page(who);
    const ui = this.cfg.ui;
    const lane2 = this.cfg.fields.lane2;
    const newLane2 = lane2.editValue === PENDING || !lane2.editValue ? '' : lane2.editValue;
    await this.step(`${this.label(who)}: open Edit for SOW ${this.sowId}`, async () => {
      await p.filterStatus(ui.status.pending);
      await p.action(await p.rowFor(this.sowId), ui.editAction).click();
      await expect(p.page.getByText(new RegExp(this.cfg.fields.lane1.caption, 'i')).first(), 'the Edit SOW form should open').toBeVisible();
    });
    await this.step('The form shows the SOW details entered by the BA', async () => {
      for (const k of ['plant', 'lane1', 'lane2'] as const) {
        const shown = await p.fieldText(this.cfg.fields[k].caption);
        expect(shown.toLowerCase(), `${this.cfg.fields[k].caption} should be pre-filled`).toContain(this.form.values[k].toLowerCase());
      }
    });
    if (who === 'ops') {
      await this.step('Plant is shown and NOT editable', async () => {
        expect(await p.fieldLocked(this.cfg.fields.plant.caption), 'Plant must be disabled / read-only for Operations').toBe(true);
        this.s.log.pass(this.role(who), 'Plant is not editable');
      });
    }
    await this.step(`Change ${lane2.caption} to "${newLane2}"`, async () => {
      expect(newLane2, `${lane2.caption} edit value (SOW_LANE2_EDIT) must be supplied`).toBeTruthy();
      await p.setField(lane2, newLane2);
    });
    const msg = await this.step(finish === 'save' ? 'Save the changes (without approving)' : `Click "${ui.saveAndApproveButton}"`, async () => {
      await p.clickButton(finish === 'save' ? ui.saveButton : ui.saveAndApproveButton);
      await p.confirmIfAsked();
      const m = await p.notification();
      this.s.log.info(this.role(who), `Message: ${m || '(none caught)'}`);
      return m;
    });
    this.form.values.lane2 = newLane2;
    this.note(`${who}Edit`, `${lane2.caption} -> ${newLane2}${finish === 'saveAndApprove' ? ' (and approved)' : ''}`);
    return msg;
  }

  // ---------------- Operations: approve / reject ----------------

  async approveFromListing(): Promise<void> {
    const p = this.page('ops');
    await this.step(`Operations: Approve SOW ${this.sowId} from the listing`, async () => {
      await p.filterStatus(this.cfg.ui.status.pending);
      await p.action(await p.rowFor(this.sowId), this.cfg.ui.approveAction).click();
      await p.confirmIfAsked();
      this.s.log.info(this.cfg.opsRole, `Message: ${(await p.notification()) || '(none caught)'}`);
    });
    this.note('action', 'Approved by Operations');
  }

  /** Reject: the reason is mandatory (an empty reason is refused, the SOW stays Pending), then reject with a reason. */
  async reject(reason = this.cfg.rejectReason): Promise<void> {
    const p = this.page('ops');
    await this.step(`Operations: click Reject on SOW ${this.sowId}`, async () => {
      await p.filterStatus(this.cfg.ui.status.pending);
      await p.action(await p.rowFor(this.sowId), this.cfg.ui.rejectAction).click();
      await expect(p.rejectDialog(), 'a popup asking for the rejection reason should open').toBeVisible();
    });
    await this.step('Submitting without a reason is refused (reason is mandatory)', async () => {
      const dlg = p.rejectDialog();
      const submit = dlg.getByRole('button', { name: new RegExp(`^\\s*(${this.cfg.ui.rejectSubmitButton}|${this.cfg.ui.rejectAction})\\s*$`, 'i') }).last();
      const disabled = await submit.isDisabled().catch(() => false);
      if (!disabled) {
        await submit.click();
        await expect(dlg, 'the popup must stay open when no reason is given').toBeVisible();
        const text = await dlg.innerText();
        const error = await p.page.locator('mat-error, .invalid-feedback, .error, .text-danger, [role="alert"]').filter({ hasText: /\S/ }).first().innerText().catch(() => '');
        expect(`${text} ${error}`.toLowerCase(), 'a "reason is required" message should be shown').toContain(this.cfg.ui.rejectReasonRequiredText.toLowerCase());
      }
      this.s.log.pass(this.cfg.opsRole, `Reject without a reason refused (${disabled ? 'Submit disabled' : 'message shown'})`);
    });
    await this.step(`Enter the reason and submit: "${reason}"`, async () => {
      await p.fillRejectReason(reason);
      await p.submitReject();
      await p.confirmIfAsked();
      await expect(p.rejectDialog(), 'the reject popup should close after submitting').toBeHidden({ timeout: 30_000 });
      this.s.log.info(this.cfg.opsRole, `Message: ${(await p.notification()) || '(none caught)'}`);
    });
    this.note('action', `Rejected by Operations: ${reason}`);
  }

  // ---------------- BA: delete ----------------

  async deleteAsBa(): Promise<void> {
    const p = this.page('ba');
    await this.step(`BA: Delete SOW ${this.sowId}`, async () => {
      await p.filterStatus(this.cfg.ui.status.pending);
      await p.action(await p.rowFor(this.sowId), this.cfg.ui.deleteAction).click();
      await p.confirmIfAsked();
      this.s.log.info('ba', `Message: ${(await p.notification()) || '(none caught)'}`);
    });
    await this.step(`SOW ${this.sowId} is no longer listed`, async () => {
      await p.page.reload();
      await p.open();
      for (const st of [this.cfg.ui.status.pending, this.cfg.ui.status.approved, this.cfg.ui.status.rejected]) {
        await p.filterStatus(st);
        expect(await p.isListed(this.sowId), `deleted SOW should not be listed under ${st}`).toBe(false);
      }
      this.s.log.pass('ba', `SOW ${this.sowId} deleted`);
    });
    this.note('action', 'Deleted by BA');
  }
}

/** True when the status shown is the expected one (letters only, case ignored: "Updated and Approved" != "Approved"). */
export function sowStatusMatches(expected: string, shown: string): boolean {
  const k = (t: string) => t.toLowerCase().replace(/&/g, 'and').replace(/[^a-z]/g, '');
  return k(expected) === k(shown);
}

/** Readable expected status for the report: /^rejected$/i -> "Rejected", /approv/i -> "contains \"approv\" (e.g. Approved)". */
function statusLabel(status: string | RegExp): string {
  if (typeof status === 'string') return status;
  const word = status.source.replace(/[^a-zA-Z ]/g, '');
  const exact = status.source.startsWith('^') && status.source.endsWith('$');
  return exact ? word.charAt(0).toUpperCase() + word.slice(1) : `contains "${word}" (e.g. Approved)`;
}

/** Readable expected toast for the report, e.g. "SOW details saved/updated successfully. SOW ID:-115". */
function toastLabel(re: RegExp, sowId: string): string {
  if (/SOW details saved/i.test(re.source)) return `SOW details saved/updated successfully. SOW ID:-${sowId}`;
  return re.source.replace(/\\/g, '').replace(/^\^|\$$/g, '');
}

/** Same calendar day in dd/MM/yyyy, dd-MM-yyyy or yyyy-MM-dd. */
function sameDate(a: string, b: string): boolean {
  const key = (t: string) => {
    const m = /(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(t) ?? null;
    if (m) return `${m[1]}${m[2].padStart(2, '0')}${m[3].padStart(2, '0')}`;
    const d = /(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/.exec(t);
    return d ? `${d[3]}${d[2].padStart(2, '0')}${d[1].padStart(2, '0')}` : t.trim();
  };
  return key(a) === key(b);
}
