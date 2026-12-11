import * as fs from 'node:fs';
import * as path from 'node:path';
import { expect, test } from '../../fixtures/auth.fixture';
import type { ScenarioContext } from '../../fixtures/auth.fixture';
import { sowConfig } from '../../config/sow.config';
import { sowDashConfig } from '../../config/sowDashboard.config';
import { sowUploadConfig, type UploadErrorCase } from '../../config/sowUpload.config';
import { computePickup } from '../../utilities/dateTimeUtils';
import { isoDate, masterColumn, readSheet, templateHeaders, writeCsv, writeFromTemplate, type SheetRead } from '../../utilities/sowExcel';
import type { DashReport, DashRow, DashSection, DashTable } from '../../utilities/report/sowDashboardHtml';
import { SowListReaderPage, type SowListRead, type SowListRow } from '../SowListReaderPage';
import { sameSlot, slotMinutes } from '../SowPage';
import { SowUploadPage, type UploadResult } from '../SowUploadPage';
import { SowFlow, type SowRecord } from './SowFlow';

/** One row of an upload file, with what must happen to it. */
export interface UploadRow {
  /** Excel row number in the upload file (header = row 1). */
  excelRow: number;
  /** "Valid 1" or the error case key. */
  key: string;
  valid: boolean;
  /** What is wrong with the row ("-" for a valid row). */
  what: string;
  error?: RegExp;
  data: Record<string, string>;
  /** Filled after the upload. */
  sowId?: string;
  errorShown?: string;
  /** A given LF masters vehicle (SOW_UPLOAD_VEHICLES): its Trailer Type and GPS ("none" = no GPS device). */
  expectType?: string;
  expectGps?: string;
  /** Data given by the user: never changed and uploaded again when refused. */
  fixed?: boolean;
}

const TZ = process.env.APP_TIMEZONE || 'Asia/Kolkata';
const two = (n: number) => String(n).padStart(2, '0');
const norm = (t: string) => (t ?? '').replace(/\s+/g, '').toLowerCase();
const shuffle = <T>(xs: T[]) => xs.map((x) => [Math.random(), x] as const).sort((a, b) => a[0] - b[0]).map(([, x]) => x);
const short = (l: string[], n = 8) => (l.length ? l.slice(0, n).join(', ') + (l.length > n ? ` (+${l.length - n} more)` : '') : '-');
/** A trailer the upload accepts: letters and digits only, up to 15 characters (template instruction 5). */
const trailerOk = (t: string) => /^[A-Z0-9]{1,15}$/i.test(t);

/** The row's own error: the errors-file text without "<ignored column>: is required". */
const ownError = (e: string) => e.replace(sowUploadConfig.ignoredRequired, ' ').replace(/\s+/g, ' ').trim();

/** YYYY-MM-DD -> DD-MM-YYYY (the upload format) */
const ddmmyyyy = (iso: string) => iso.split('-').reverse().join('-');

function randomReason(length = 500): string {
  const chars = 'abcdefghijklmnopqrstuvwxyz ABCDEFGHIJKLMNOPQRSTUVWXYZ 0123456789';
  let out = 'Automation I2679 upload reject: ';
  while (out.length < length) {
    const c = chars[Math.floor(Math.random() * chars.length)];
    if (c === ' ' && (out.endsWith(' ') || out.length === length - 1)) continue;
    out += c;
  }
  return out;
}

/**
 * I2679 - SOW bulk upload by a BA (TC22, TC23). UNVERIFIED against the live portal: the upload is not working in QA yet
 * (2026-12-09); captions and expected errors are in config/sowUpload.config.ts.
 *
 * TC22: one file with 3 valid rows and one row per error case. The valid rows must be created (and only they), the
 * rows with errors must come back at once in SOW_Upload_Errors with their exact error, and not be created. The 3 SOWs are
 * then reviewed by the Operations Manager (Reject / Approve / Update and Approve) and validated again as the
 * Operations Manager and as the BA, exactly like TC17.
 * TC23: file-level negatives (wrong file type, wrong header, empty file, more than 200 rows, every row invalid).
 */
export class SowUploadFlow {
  readonly sow: SowFlow;
  readonly report: DashReport;
  private n = 0;
  private readonly cfg = sowUploadConfig;
  /** The template downloaded from the portal in this run (falls back to cfg.template). */
  private tmplFile = '';
  private get template(): string {
    return this.tmplFile || this.cfg.template;
  }
  private readonly col = sowUploadConfig.columns;
  private lastPage?: import('@playwright/test').Page;
  private readonly usedTrailers = new Set<string>();
  private readonly usedMobiles = new Set<string>();

  constructor(private readonly s: ScenarioContext) {
    this.sow = new SowFlow(s);
    this.report = {
      kind: 'upload',
      title: 'SOW bulk upload (BA) validated in the SOW List, the SOW_Upload_Errors file and the Operations Manager login',
      rules: [
        `Upload file = the template downloaded from the portal in this run ("${this.cfg.sheet}" sheet, header unchanged): ${this.cfg.templateColumns.join(', ')}. ${this.cfg.ignoredColumns.join(', ')} are removed from the template (ticket "Template Changes and LF Master Validations").`,
        'Valid rows: Plant Code, Reported Date (DD-MM-YYYY, today or later; for today the slot must start later than now), Reporting Slot and Lanes from the Master Data, a vehicle that is in LF masters with a Trailer Type serviced at the plant, Lane 1 different from Lane 2, and the mobile of a driver in LF masters (10 digits, or 12 digits starting with 91).',
        'LF masters: the Trailer Type and GPS of a created SOW come from its vehicle, the Driver Name, Licence No and DOB from its driver (checked in the SOW Preview). A vehicle not in LF masters, a vehicle without Trailer Type, a driver not in LF masters, a driver without Licence / DOB, and a mobile that is not 10 digits or 91 + 10 digits are rejected with their own error.',
        'Every row with an error has exactly ONE problem; the rest of that row is valid.',
        'Rows without errors are created; rows with errors are NOT created and come back at once in the SOW_Upload_Errors file (only those rows), each with its exact error in the "Errors" column.',
        'Created / not created is checked in the SOW List of the BA (count before and after, and per trailer) and of the Operations Manager.',
        'The created SOWs are then Rejected (500-character reason), Approved, and Updated and Approved by the Operations Manager, and validated again as the Operations Manager and the BA (SOW List and SOW Preview), like TC17.',
        'A valid row refused only because its trailer already has a SOW in that slot is fixed (another trailer / slot) and uploaded again, as the template instructions say.',
      ],
      sections: [],
    };
  }

  step<T>(title: string, body: () => Promise<T>): Promise<T> {
    return test.step(`Step ${++this.n}: ${title}`, body);
  }

  async login(who: 'ba' | 'ops'): Promise<void> {
    await this.sow.login(who);
    this.lastPage = this.sow.page(who).page;
  }

  async logout(who: 'ba' | 'ops'): Promise<void> {
    await this.sow.logout(who);
  }

  async attach(): Promise<void> {
    const file = test.info().outputPath('sow-upload.json');
    fs.writeFileSync(file, JSON.stringify(this.report, null, 2));
    await test.info().attach('SOW Upload report', { path: file, contentType: 'application/json' });
  }

  private attachFile(name: string, file: string | undefined): void {
    if (!file || !fs.existsSync(file)) return;
    const info = test.info();
    if (!info.attachments.some((a) => a.path === file)) {
      info.attachments.push({ name, path: file, contentType: file.endsWith('.csv') ? 'text/csv' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    }
  }

  /** Ends a section: each failed row is logged; ONE soft failure lists them, so the run goes on. */
  close(sec: DashSection): void {
    this.report.sections.push(sec);
    const failed = sec.tables.filter((t) => !t.info).flatMap((t) => t.rows.filter((r) => !r.ok).map((r) => `${t.title}: ${r.why ?? r.cells.join(' | ')}`));
    for (const f of failed) this.s.log.fail('ba', `${sec.login} - ${sec.title}: ${f}`);
    expect.soft(failed, `${sec.login} - ${sec.title}: every check should pass`).toEqual([]);
  }

  /** Runs one part and keeps going if it breaks: the error becomes a failed row (with a screenshot). */
  private async guard(sec: DashSection, what: string, run: () => Promise<void>): Promise<void> {
    try {
      await run();
    } catch (e) {
      const text = e instanceof Error ? e.message : String(e);
      const first = text.split('\n').find((l) => l.trim())?.trim() ?? 'error';
      const waiting = /waiting for (.+)/.exec(text)?.[1]?.trim();
      const msg = waiting ? `${first} (waiting for ${waiting})` : first;
      sec.tables.push({ title: `${what} - could not be completed`, columns: ['Error'], rows: [{ cells: [msg], ok: false, why: `${what} stopped: ${msg}` }] });
      const page = this.lastPage;
      if (page) {
        const file = test.info().outputPath(`stopped-${what.replace(/\W+/g, '_')}-${Date.now()}.png`);
        if (await page.screenshot({ path: file, fullPage: true }).then(() => true, () => false)) test.info().attachments.push({ name: `${what} - screenshot where it stopped`, path: file, contentType: 'image/png' });
        await page.keyboard.press('Escape').catch(() => undefined);
      }
    }
  }

  // ---------------- test data ----------------

  private pool(file: string, envName: string): string[] {
    const f = process.env[envName]?.trim() || path.join(process.cwd(), 'testData', file);
    return fs.existsSync(f) ? shuffle([...new Set(fs.readFileSync(f, 'utf8').split(/\r?\n/).map((l) => l.trim().toUpperCase()).filter((l) => l && !l.startsWith('#')))]) : [];
  }

  private trailers?: string[];
  private mobiles?: string[];

  /** A random trailer of the user's list (never invented), not used yet in this test. */
  private nextTrailer(): string {
    this.trailers ??= this.pool('sow-trailers.txt', 'SOW_TRAILER_FILE').map((t) => t.replace(/\s+/g, '')).filter(trailerOk);
    const t = this.trailers.find((x) => !this.usedTrailers.has(x));
    if (!t) throw new Error('No unused trailer left in testData/sow-trailers.txt');
    this.usedTrailers.add(t);
    return t;
  }

  /** A random driver mobile of the user's list (last 10 digits), not used yet in this test. */
  private nextMobile(): string {
    this.mobiles ??= this.pool('sow-drivers.txt', 'SOW_DRIVER_FILE').map((m) => m.replace(/\D/g, '').slice(-10)).filter((m) => m.length === 10);
    const m = this.mobiles.find((x) => !this.usedMobiles.has(x));
    if (!m) throw new Error('No unused driver mobile left in testData/sow-drivers.txt');
    this.usedMobiles.add(m);
    return m;
  }

  /** A 10-digit mobile of no driver: 60000 + 5 random digits, never one of the user's driver list. */
  private unknownMobile(): string {
    this.mobiles ??= this.pool('sow-drivers.txt', 'SOW_DRIVER_FILE').map((m) => m.replace(/\D/g, '').slice(-10)).filter((m) => m.length === 10);
    for (;;) {
      const m = `60000${String(Math.floor(Math.random() * 1e5)).padStart(5, '0')}`;
      if (!this.mobiles.includes(m) && !this.usedMobiles.has(m)) {
        this.usedMobiles.add(m);
        return m;
      }
    }
  }

  /** Error cases that were not run (their test data is not in .env). */
  readonly notRun: { key: string; what: string; env: string }[] = [];

  /** The Download Template: the 4 columns removed, the 7 columns in order. */
  private async templateTable(title: string): Promise<DashTable> {
    const got = this.tmplFile ? await templateHeaders(this.tmplFile, this.cfg.sheet) : [];
    const want = this.cfg.templateColumns;
    const same = got.length === want.length && got.every((h, i) => norm(h) === norm(want[i]));
    const has = (h: string) => got.some((g) => norm(g) === norm(h));
    return {
      title,
      formula: 'Ticket "Template Changes and LF Master Validations": Trailer Type, Driver Name, Driver Licence No and Driver DOB are removed from the Download Template (they come from LF masters).',
      columns: ['What', 'Expected', 'Shown'],
      rows: [
        { cells: ['Download Template', 'downloaded from the upload screen', this.tmplFile ? path.basename(this.tmplFile) : 'NOT downloaded (no template button)'], ok: !!this.tmplFile, why: 'the Download Template could not be downloaded' },
        { cells: ['Columns (in order)', want.join(', '), got.join(', ') || '-'], ok: same, why: `Download Template columns: ${got.join(', ') || '-'}; expected ${want.join(', ')}` },
        ...this.cfg.ignoredColumns.map((h) => ({ cells: [`"${h}"`, 'removed', has(h) ? 'STILL IN THE TEMPLATE' : 'removed'], ok: !has(h), why: `"${h}" is still in the Download Template` })),
      ],
    };
  }

  private slots: string[] = [];
  private lanes: string[] = [];
  private plants: string[] = [];
  /** Reported Date of the valid rows (tomorrow when it is still this month, else today) and its usable slots. */
  schedule = { iso: '', date: '', today: '', yesterday: '', usable: [] as string[], started: [] as string[] };

  async prepare(): Promise<void> {
    // The live template (columns, Master Data, Plant Trailer Types) from the portal, once per test.
    if (!this.tmplFile) {
      const up = new SowUploadPage(this.sow.page('ba').page);
      await up.open();
      const f = await up.downloadTemplate(test.info().outputPath('SOW_Upload_Template_portal.xlsx')).catch(() => undefined);
      await this.sow.page('ba').page.keyboard.press('Escape').catch(() => undefined);
      if (f) {
        this.tmplFile = f;
        this.attachFile('Template (downloaded from the portal)', f);
      }
    }
    const t = this.template;
    this.slots = await masterColumn(t, this.cfg.masterSheet, 'Reporting Slot');
    this.lanes = await masterColumn(t, this.cfg.masterSheet, 'Lane');
    this.plants = await masterColumn(t, this.cfg.masterSheet, 'Plant Code');
    const pt = await readSheet(t, 'Plant Trailer Types');
    this.plantTypes = pt.rows.filter((r) => norm(r.values['Plant Code'] ?? '') === norm(this.cfg.data.plant)).map((r) => r.values['Allowed Trailer Type']).filter(Boolean);
    const now = computePickup(new Date(), TZ, 0);
    const tomorrow = computePickup(new Date(), TZ, 24 * 60);
    const yesterday = computePickup(new Date(), TZ, -24 * 60);
    const nowMin = slotMinutes(now.time24)[0] ?? 0;
    const sameMonth = tomorrow.isoDate.slice(0, 7) === now.isoDate.slice(0, 7);
    // The SOW List shows the current month by default: the SOWs must be dated this month to be found there.
    const usableToday = this.slots.filter((x) => (slotMinutes(x)[0] ?? 0) > nowMin + this.cfg.data.leadMinutes);
    const iso = sameMonth ? tomorrow.isoDate : now.isoDate;
    const usable = sameMonth ? this.slots.filter((x) => { const m = slotMinutes(x)[0] ?? 0; return m >= 6 * 60 && m <= 21 * 60; }) : usableToday;
    test.skip(!usable.length, `No Reporting Slot left this month after ${now.time24} (last day of the month): run the upload test tomorrow`);
    this.schedule = {
      iso,
      date: ddmmyyyy(iso),
      today: ddmmyyyy(now.isoDate),
      yesterday: ddmmyyyy(yesterday.isoDate),
      usable,
      started: this.slots.filter((x) => (slotMinutes(x)[0] ?? 0) + 30 < nowMin),
    };
    expect(this.lanes, 'the template Master Data should list the lanes').toContain(this.cfg.data.lane1);
  }

  private usedSlots = new Set<string>();
  private nextSlot(): string {
    const free = this.schedule.usable.filter((x) => !this.usedSlots.has(x));
    const s = shuffle(free.length ? free : this.schedule.usable)[0];
    this.usedSlots.add(s);
    return s;
  }

  /** A valid row: plant, date, slot, a new trailer and mobile, the lanes; the ignored columns empty. */
  /** Trailer Type allowed at the plant (template "Plant Trailer Types"). */
  private plantTypes: string[] = [];
  /** Trailer -> Trailer Type, from the SOW List (the type the portal already holds for that trailer). */
  readonly knownTypes = new Map<string, string>();
  /** Trailers that already have a SOW on the Reported Date of the valid rows (avoided for the valid rows). */
  private readonly busy = new Set<string>();
  private drivers = 0;

  /** A trailer for a valid row: a real vehicle whose type is known and allowed at the plant (never a ZZ test vehicle). */
  private validTrailer(): string {
    {
      const ok = (t: string) => !this.plantTypes.length || this.plantTypes.some((x) => norm(x) === norm(t));
      const t = shuffle([...this.knownTypes.entries()]).find(([tr, ty]) => !this.usedTrailers.has(tr) && !this.busy.has(tr) && !/^ZZ/i.test(tr) && trailerOk(tr) && ok(ty))?.[0];
      if (t) {
        this.usedTrailers.add(t);
        return t;
      }
    }
    return this.nextTrailer();
  }

  /** Fills Trailer Type, Driver Name, Driver Licence No and Driver DOB of a valid row (QA still requires them). */
  private fillRequired(d: Record<string, string>): void {
    if (!this.cfg.data.fillRequired) return;
    const c = this.col;
    const n = ++this.drivers;
    d[c.trailerType] = this.knownTypes.get(d[c.trailer]) ?? this.plantTypes[0] ?? '';
    // Letters only: A, B, ... Z, AA, AB ... (digits are refused in a driver name).
    const letters = (k: number): string => (k > 26 ? letters(Math.floor((k - 1) / 26)) : '') + String.fromCharCode(65 + ((k - 1) % 26));
    d[c.driverName] = `${this.cfg.data.driverNamePrefix} ${letters(n)}`;
    // A NEW licence number (15 characters, like MH1220260012345), so no existing driver is updated.
    d[c.licence] = `MH12${new Date().getFullYear()}${String(Date.now() % 1e6).padStart(6, '0')}${n % 10}`;
    d[c.dob] = this.cfg.data.driverDob;
  }

  private validData(fill = false): Record<string, string> {
    const c = this.col;
    if (fill) {
      const d = this.validDataBase(this.validTrailer());
      this.fillRequired(d);
      return d;
    }
    return this.validDataBase(this.nextTrailer());
  }

  private validDataBase(trailer: string): Record<string, string> {
    const c = this.col;
    return {
      [c.plant]: this.cfg.data.plant,
      [c.date]: this.schedule.date,
      [c.slot]: this.nextSlot(),
      [c.trailer]: trailer,
      [c.lane1]: this.cfg.data.lane1,
      [c.lane2]: this.cfg.data.lane2 === this.cfg.data.lane1 ? this.lanes.find((l) => l !== this.cfg.data.lane1)! : this.cfg.data.lane2,
      [c.mobile]: this.nextMobile(),
    };
  }

  /** The data of one error case: a valid row with exactly one problem. */
  private errorData(k: UploadErrorCase['key'], valid: UploadRow[]): Record<string, string> | undefined {
    const c = this.col;
    const d = this.validData();
    const t = d[c.trailer];
    const y = Number(this.schedule.iso.slice(0, 4));
    switch (k) {
      case 'plantMissing': d[c.plant] = ''; break;
      case 'plantUnknown': d[c.plant] = 'ZZ99'; break;
      case 'datePast': d[c.date] = this.schedule.yesterday; break;
      case 'dateFormat': d[c.date] = this.schedule.iso.replace(/-/g, '/'); break;
      case 'dateInvalid': d[c.date] = `31-02-${y + 1}`; break;
      case 'dateMissing': d[c.date] = ''; break;
      case 'slotStarted':
        if (!this.schedule.started.length) return undefined; // just after midnight: no slot has started yet today
        d[c.date] = this.schedule.today;
        d[c.slot] = this.schedule.started[0];
        break;
      case 'slotMissing': d[c.slot] = ''; break;
      case 'slotUnknown': d[c.slot] = '25:00 to 25:30'; break;
      case 'trailerMissing': d[c.trailer] = ''; break;
      case 'trailerChars': d[c.trailer] = `${t.slice(0, 4)}@${t.slice(4)}#`; break;
      case 'trailerLong': d[c.trailer] = (t + '1234567890123456').slice(0, 16); break;
      case 'trailerUnknown':
        // Complete row (QA checks the trailer only when the rest of the row is filled): only the trailer is unknown.
        d[c.trailer] = `ZZ${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
        this.fillRequired(d);
        break;
      case 'trailerNoType':
        if (!this.cfg.data.trailerNoType) return undefined;
        d[c.trailer] = this.cfg.data.trailerNoType;
        break;
      case 'mobile11': d[c.mobile] = `${d[c.mobile]}1`; break;
      case 'mobile12Not91': d[c.mobile] = `88${d[c.mobile]}`; break;
      case 'driverUnknown': d[c.mobile] = this.unknownMobile(); break;
      case 'driverUnknown91': d[c.mobile] = `91${this.unknownMobile()}`; break;
      case 'lane1Missing': d[c.lane1] = ''; break;
      case 'laneUnknown': d[c.lane1] = 'ATLANTIS'; break;
      case 'lane2Missing': d[c.lane2] = ''; break;
      case 'sameLanes': d[c.lane2] = d[c.lane1]; break;
      case 'mobileShort': d[c.mobile] = d[c.mobile].slice(0, 9); break;
      case 'mobileLetters': d[c.mobile] = `${d[c.mobile].slice(0, 6)}ABCD`; break;
      case 'dupTrailer':
        // Same trailer (and its type) as valid row 1, same date and slot, another driver.
        d[c.trailer] = valid[0].data[c.trailer];
        d[c.date] = valid[0].data[c.date];
        d[c.slot] = valid[0].data[c.slot];
        this.fillRequired(d);
        if (valid[0].data[c.trailerType]) d[c.trailerType] = valid[0].data[c.trailerType];
        break;
      case 'dupDriver': {
        // Same driver as valid row 2 (name, mobile, licence, DOB), same date and slot, another trailer.
        const v = valid[1 % valid.length].data;
        this.fillRequired(d);
        for (const h of [c.mobile, c.driverName, c.licence, c.dob, c.date, c.slot]) if (v[h]) d[h] = v[h];
        break;
      }
      default: return undefined;
    }
    return d;
  }

  /** TC22 file: valid rows spread between the error rows (the in-file duplicates come after the rows they repeat). */
  buildMainRows(): UploadRow[] {
    const valid: UploadRow[] = Array.from({ length: this.cfg.data.validRows }, (_, i) => ({ excelRow: 0, key: `Valid ${i + 1}`, valid: true, what: '-', data: this.validData(true) }));
    // Ticket: a 12-digit mobile starting with 91 is the 10-digit mobile (the 91 is ignored).
    const v91 = valid[this.cfg.data.mobile91ValidRow - 1];
    if (v91) {
      v91.data[this.col.mobile] = `91${v91.data[this.col.mobile]}`;
      v91.what = 'Valid, Driver Mobile written as 91 + 10 digits';
    }
    const errors: UploadRow[] = [];
    // Vehicles given by the user (SOW_UPLOAD_VEHICLES): created when their Trailer Type is serviced at the plant.
    for (const x of this.cfg.data.extraVehicles) {
      const d = this.validDataBase(x.trailer);
      this.usedTrailers.add(x.trailer);
      const serviced = !this.plantTypes.length || this.plantTypes.some((t) => norm(t) === norm(x.type));
      const what = `Vehicle ${x.trailer} of LF masters: Trailer Type ${x.type || '-'}, GPS ${/^none$/i.test(x.gps) ? 'none' : x.gps || '-'}${x.note ? `, ${x.note}` : ''}`;
      if (serviced) valid.push({ excelRow: 0, key: `Vehicle ${x.trailer}`, valid: true, what, data: d, expectType: x.type, expectGps: x.gps, fixed: true });
      else errors.push({ excelRow: 0, key: `Vehicle ${x.trailer}`, valid: false, what: `${what}; ${x.type} is not serviced at ${this.cfg.data.plant}`, error: /Trailer Number:.*not serviced at plant/i, data: d, fixed: true });
    }
    this.notRun.length = 0;
    for (const ec of this.cfg.errorCases) {
      if (ec.key === 'driverNoLicence') {
        // One row per driver given by the user: in LF masters, but without Licence No and/or DOB.
        if (!this.cfg.data.driversIncomplete.length) this.notRun.push({ key: ec.key, what: ec.what, env: this.cfg.optionalCases[ec.key] });
        for (const x of this.cfg.data.driversIncomplete) {
          const d = this.validData();
          d[this.col.mobile] = x.mobile;
          errors.push({ excelRow: 0, key: `driverNoLicence ${x.mobile}`, valid: false, what: `Driver ${x.mobile} of LF masters: ${x.what}`, error: ec.error, data: d, fixed: true });
        }
        continue;
      }
      const data = this.errorData(ec.key, valid);
      if (data) errors.push({ excelRow: 0, key: ec.key, valid: false, what: ec.what, error: ec.error, data });
      else if (this.cfg.optionalCases[ec.key]) this.notRun.push({ key: ec.key, what: ec.what, env: this.cfg.optionalCases[ec.key] });
    }
    const late = errors.filter((r) => r.key === 'dupTrailer' || r.key === 'dupDriver');
    const rest = errors.filter((r) => !late.includes(r));
    const chunk = Math.ceil(rest.length / valid.length);
    const rows: UploadRow[] = [];
    valid.forEach((v, i) => rows.push(v, ...rest.slice(i * chunk, (i + 1) * chunk)));
    rows.push(...late);
    rows.forEach((r, i) => (r.excelRow = i + 2));
    return rows;
  }

  private rowCells(r: UploadRow): string[] {
    const c = this.col;
    return [c.plant, c.date, c.slot, c.trailer, c.lane1, c.lane2, c.mobile].map((h) => r.data[h] || '(empty)');
  }

  private dataTable(title: string, rows: UploadRow[], formula: string): DashTable {
    return {
      title,
      formula,
      columns: ['Excel row', 'Case', 'What is wrong', 'Plant Code', 'Reported Date', 'Reporting Slot', 'Trailer Number', 'Lane 1', 'Lane 2', 'Driver Mobile', 'Expected'],
      rows: rows.map((r) => ({ cells: [String(r.excelRow), r.key, r.what, ...this.rowCells(r), r.valid ? 'SOW created' : 'Error, not created'], ok: true })),
      info: true,
    };
  }

  private async writeFile(name: string, rows: UploadRow[], header?: Record<string, string>): Promise<string> {
    const file = test.info().outputPath(name);
    await writeFromTemplate(this.template, file, this.cfg.sheet, rows.map((r) => r.data), header);
    this.attachFile(`Upload file - ${name}`, file);
    return file;
  }

  // ---------------- SOW List snapshots ----------------

  private list(who: 'ba' | 'ops'): SowListReaderPage {
    return new SowListReaderPage(this.sow.page(who).page, sowDashConfig);
  }

  /** Default list (current month) total. */
  private async total(who: 'ba' | 'ops'): Promise<number> {
    const l = this.list(who);
    await l.open();
    await l.resetFilters();
    return (await l.showing()).total;
  }

  /**
   * The whole SOW List of the login for the current month (the default after Reset), every page. Read once before and
   * once after an upload: the SOW IDs that appear are the SOWs the upload created (no search per trailer).
   */
  private async readMonth(who: 'ba' | 'ops'): Promise<SowListRead> {
    const l = this.list(who);
    await l.open();
    await l.resetFilters();
    return l.readAll();
  }

  /** The list row of an upload row: same Trailer Number, Reported Date and Reporting Slot. */
  private sameData(x: SowListRow, r: UploadRow): boolean {
    return norm(x.trailerNumber) === norm(r.data[this.col.trailer] ?? '') && !!this.matchRow([x], r);
  }

  /** The SOW of a row in a trailer's list: same Reported Date and Reporting Slot. */
  private matchRow(list: SowListRow[], r: UploadRow): SowListRow | undefined {
    const iso = isoDate(r.data[this.col.date] ?? '');
    return list.find((x) => x.reportingDate === iso && sameSlot(x.reporting, r.data[this.col.slot] ?? ''));
  }

  // ---------------- errors file ----------------

  /** Finds each uploaded row in the errors file (by its data, or by a "Row" column when the file has one). */
  private matchErrors(read: SheetRead, rows: UploadRow[]): { byRow: Map<UploadRow, string>; unknown: string[]; errorsHeader?: string } {
    const errorsHeader = read.headers.find((h) => this.cfg.errorsColumn.test(h));
    const rowHeader = read.headers.find((h) => /^\s*(excel\s*)?row(\s*(no|number|#))?\s*$/i.test(h));
    const keyCols = [this.col.plant, this.col.date, this.col.slot, this.col.trailer, this.col.lane1, this.col.lane2, this.col.mobile];
    const keyOf = (v: Record<string, string>) => keyCols.map((h) => (h === this.col.date ? isoDate(v[h] ?? '') || norm(v[h] ?? '') : norm(v[h] ?? ''))).join('|');
    const byRow = new Map<UploadRow, string>();
    const unknown: string[] = [];
    for (const er of read.rows) {
      const err = errorsHeader ? er.values[errorsHeader] ?? '' : '';
      const byNo = rowHeader ? rows.find((r) => String(r.excelRow) === er.values[rowHeader].trim()) : undefined;
      const hit = byNo ?? rows.find((r) => !byRow.has(r) && keyOf(r.data) === keyOf(er.values)) ?? rows.find((r) => !byRow.has(r) && norm(r.data[this.col.trailer]) === norm(er.values[this.col.trailer] ?? '') && norm(r.data[this.col.mobile]) === norm(er.values[this.col.mobile] ?? ''));
      if (hit) byRow.set(hit, err);
      else unknown.push(`errors file row ${er.excelRow}: ${keyCols.map((h) => er.values[h] || '-').join(' / ')} - ${err}`);
    }
    return { byRow, unknown, errorsHeader };
  }

  /** Checks of the upload itself (screen message, errors file downloaded at once, its name and type). */
  private uploadChecks(res: UploadResult, expectCreated: number, expectFailed: number): DashRow[] {
    const rows: DashRow[] = [
      { cells: ['Upload control', 'found', res.where], ok: true },
      { cells: ['File types accepted (input)', '.xlsx', res.accept || '(not restricted)'], ok: !res.accept || /xlsx/i.test(res.accept), why: `the file input accepts "${res.accept}"` },
      { cells: ['Message after the upload', 'shown', res.message || '(none)'], ok: !!res.message, why: 'no message was shown after the upload' },
    ];
    if (res.created !== undefined) rows.push({ cells: ['SOWs created (message)', String(expectCreated), String(res.created)], ok: res.created === expectCreated, why: `the message says ${res.created} created, expected ${expectCreated}` });
    if (res.failed !== undefined) rows.push({ cells: ['Rows with errors (message)', String(expectFailed), String(res.failed)], ok: res.failed === expectFailed, why: `the message says ${res.failed} rows with errors, expected ${expectFailed}` });
    if (expectFailed) {
      rows.push(
        { cells: ['SOW_Upload_Errors downloaded at once', `within ${this.cfg.upload.downloadWaitMs / 1000} s`, res.errorsFile ? `${res.downloadSec} s` : 'not downloaded'], ok: !!res.errorsFile, why: 'the SOW_Upload_Errors file was not downloaded after the upload' },
        { cells: ['Errors file name', 'SOW_Upload_Errors*.xlsx', res.errorsFileName ?? '-'], ok: !!res.errorsFileName && this.cfg.errorsFileName.test(res.errorsFileName) && /\.xlsx$/i.test(res.errorsFileName), why: `errors file name "${res.errorsFileName ?? '-'}"` },
      );
    } else rows.push({ cells: ['SOW_Upload_Errors', 'not downloaded (no row has an error)', res.errorsFile ? res.errorsFileName ?? 'downloaded' : 'not downloaded'], ok: !res.errorsFile, why: 'an errors file was downloaded although every row is valid' });
    return rows;
  }

  // ---------------- TC22 ----------------

  async uploadValidAndInvalid(): Promise<void> {
    const c = this.col;
    const ba = 'ba';
    const sec: DashSection = { title: 'Upload with valid rows and rows with errors', login: this.sow.label(ba) === 'BA' ? 'BA 1' : this.sow.label(ba), period: '', month: '', tables: [] };
    await this.prepare();
    sec.period = `Reported Date of the valid rows: ${this.schedule.date}`;
    sec.month = this.schedule.date;
    sec.tables.push(await this.templateTable('0. Download Template'));
    // Before: the BA's whole SOW List of the month (every page), read once. It also gives each trailer's Trailer Type.
    let before = 0;
    await this.step('BA: SOW List before the upload (current month, every page)', () =>
      this.guard(sec, 'SOW List before the upload', async () => {
        const read = await this.readMonth(ba);
        before = read.total;
        for (const x of read.rows) {
          this.beforeIds.add(x.sowId);
          if (x.baName) this.baName = x.baName;
          if (x.trailerType && trailerOk(x.trailerNumber)) this.knownTypes.set(x.trailerNumber.toUpperCase(), x.trailerType);
          if (x.reportingDate === this.schedule.iso) this.busy.add(x.trailerNumber.toUpperCase());
        }
      }),
    );
    const rows = this.buildMainRows();
    const valid = rows.filter((r) => r.valid);
    const bad = rows.filter((r) => !r.valid);
    let file = '';
    await this.step(`Build the upload file: ${valid.length} valid rows and ${bad.length} rows with errors`, async () => {
      file = await this.writeFile('SOW_Upload_TC22.xlsx', rows);
      sec.tables.push(this.dataTable('1. Upload file (test data)', rows, `Generated from the template downloaded from the portal (${path.basename(this.template)}). ${valid.length} valid rows (Excel rows ${valid.map((r) => r.excelRow).join(', ')}): vehicles of LF masters whose Trailer Type is serviced at ${this.cfg.data.plant}, drivers of LF masters (testData/sow-drivers.txt)${valid[this.cfg.data.mobile91ValidRow - 1] ? `, row ${valid[this.cfg.data.mobile91ValidRow - 1].excelRow} with the mobile as 91 + 10 digits` : ''}. ${bad.length} rows with ONE error each.`));
      if (this.notRun.length) sec.tables.push({ title: '1a. Error cases not run (test data missing)', formula: 'These cases need a specific record of LF masters. Put it in .env and run again.', columns: ['Case', 'What', 'Set in .env'], rows: this.notRun.map((x) => ({ cells: [x.key, x.what, x.env], ok: true })), info: true });
    });


    // Upload.
    let res: UploadResult | undefined;
    await this.step('BA: upload the file', () =>
      this.guard(sec, 'Upload', async () => {
        const up = new SowUploadPage(this.sow.page(ba).page);
        await up.open();
        res = await up.upload(file, test.info().outputPath('downloads'));
        this.attachFile('SOW_Upload_Errors (downloaded)', res.errorsFile);
        sec.tables.push({ title: '2. Upload', formula: 'The rows without errors are created; the rows with errors come back at once in SOW_Upload_Errors.', columns: ['What', 'Expected', 'Shown'], rows: this.uploadChecks(res, valid.length, bad.length) });
      }),
    );

    // Errors file: only the rows with errors, each with its exact error.
    let inErrors = new Map<UploadRow, string>();
    await this.step('SOW_Upload_Errors: only the rows with errors, each with its error', () =>
      this.guard(sec, 'SOW_Upload_Errors file', async () => {
        if (!res?.errorsFile) throw new Error('the SOW_Upload_Errors file was not downloaded');
        const read = await readSheet(res.errorsFile);
        const m = this.matchErrors(read, rows);
        inErrors = m.byRow;
        const tmpl = await templateHeaders(this.template, this.cfg.sheet);
        const missingCols = tmpl.filter((h) => !read.headers.some((x) => norm(x) === norm(h)));
        const highlighted = read.rows.filter((r) => r.highlighted).length;
        sec.tables.push({
          title: '3. SOW_Upload_Errors file',
          formula: `Downloaded as ${res.errorsFileName}. It must hold the upload columns + an "Errors" column, and ONLY the ${bad.length} rows with errors.`,
          columns: ['What', 'Expected', 'Shown'],
          rows: [
            { cells: ['Sheets', '-', read.sheets.join(', ')], ok: true },
            { cells: ['"Errors" column', 'present', m.errorsHeader ?? '(missing)'], ok: !!m.errorsHeader, why: `no "Errors" column (columns: ${read.headers.join(', ')})` },
            { cells: ['Upload columns kept', tmpl.join(', '), missingCols.length ? `missing: ${missingCols.join(', ')}` : 'all present'], ok: !missingCols.length, why: `columns missing in the errors file: ${missingCols.join(', ')}` },
            { cells: ['Rows in the file', String(bad.length), String(read.rows.length)], ok: read.rows.length === bad.length, why: `${read.rows.length} rows in the errors file, expected ${bad.length}` },
            { cells: ['Rows not in the upload file', '-', short(m.unknown, 3)], ok: !m.unknown.length, why: `rows of the errors file not matching any uploaded row: ${short(m.unknown, 3)}` },
            { cells: ['Valid rows in the errors file', 'none', short(valid.filter((v) => inErrors.has(v)).map((v) => `row ${v.excelRow}: ${inErrors.get(v)}`))], ok: valid.every((v) => !inErrors.has(v)), why: `valid rows returned with an error: ${valid.filter((v) => inErrors.has(v)).map((v) => `row ${v.excelRow} (${inErrors.get(v)})`).join('; ')}` },
            { cells: ['Highlighted rows', 'rows to fix', `${highlighted} of ${read.rows.length}`], ok: true },
          ],
        });
      }),
    );

    // After: the SOW List of the BA. Valid rows created (once), rows with errors not created.
    // SOWs created by the uploads of this test = SOW IDs not in the list before.
    let after = 0;
    const newRows: SowListRow[] = [];
    await this.step('BA: SOW List after the upload (current month, every page): new SOWs = valid rows only', () =>
      this.guard(sec, 'SOW List after the upload', async () => {
        const read = await this.readMonth(ba);
        after = read.total;
        newRows.push(...read.rows.filter((x) => !this.beforeIds.has(x.sowId)));
      }),
    );
    for (const v of valid) v.sowId = newRows.find((x) => this.sameData(x, v))?.sowId;

    // Valid rows refused only because the trailer is busy: fix (another trailer / slot) and upload again.
    for (let attempt = 1; attempt <= this.cfg.data.retries; attempt++) {
      // Only a row refused because its trailer / driver is busy in that slot can be fixed by another trailer / slot.
      const refused = valid.filter((v) => !v.fixed && !v.sowId && (this.cfg.existingOverlapError.test(ownError(inErrors.get(v) ?? '')) || /Trailer Type|Trailer Number|Driver Mobile/i.test(ownError(inErrors.get(v) ?? ''))));
      if (!refused.length) break;
      await this.step(`Valid rows not created (${refused.map((r) => r.excelRow).join(', ')}): fixed and uploaded again (attempt ${attempt})`, () =>
        this.guard(sec, `Upload again (attempt ${attempt})`, async () => {
          const notes = refused.map((r) => `row ${r.excelRow} ${r.data[c.trailer]} ${r.data[c.slot]}: ${inErrors.get(r) ?? 'not created, no error given'}`);
          for (const r of refused) {
            const why = ownError(inErrors.get(r) ?? '');
            r.data[c.trailer] = this.validTrailer();
            r.data[c.slot] = this.nextSlot();
            if (/driver/i.test(why)) r.data[c.mobile] = `${r.data[c.mobile].length === 12 ? '91' : ''}${this.nextMobile()}`;
            this.fillRequired(r.data);
          }
          const fix = await this.writeFile(`SOW_Upload_TC22_fix${attempt}.xlsx`, refused);
          const b = new Set((await this.readMonth(ba)).rows.map((x) => x.sowId));
          const res2 = await new SowUploadPage(this.sow.page(ba).page).upload(fix, test.info().outputPath('downloads')).catch(async () => {
            const up = new SowUploadPage(this.sow.page(ba).page);
            await up.open();
            return up.upload(fix, test.info().outputPath('downloads'));
          });
          this.attachFile(`SOW_Upload_Errors (attempt ${attempt})`, res2.errorsFile);
          const a = await this.readMonth(ba);
          after = a.total;
          newRows.push(...a.rows.filter((x) => !b.has(x.sowId)));
          for (const r of refused) r.sowId = newRows.find((x) => this.sameData(x, r))?.sowId;
          sec.tables.push({
            title: `2${String.fromCharCode(96 + attempt)}. Valid rows uploaded again (attempt ${attempt})`,
            formula: 'A valid row the portal refused (e.g. its trailer already has a SOW in that slot) gets another trailer / slot and is uploaded again.',
            columns: ['Excel row', 'Refused because', 'New Trailer Number', 'New Reporting Slot', 'SOW ID'],
            rows: refused.map((r, i) => ({ cells: [String(r.excelRow), notes[i], r.data[c.trailer], r.data[c.slot], r.sowId ?? '(not created)'], ok: !!r.sowId, why: `row ${r.excelRow} still not created after attempt ${attempt}: ${res2.message}` })),
          });
        }),
      );
    }

    // The SOWs the upload created, with their SOW ID (user 2026-12-09: show the ID of every record created).
    sec.tables.push({
      title: '3a. SOWs created by the upload',
      formula: 'New SOW IDs in the BA SOW List after the upload, each matched to its Excel row by Trailer Number, Reported Date and Reporting Slot. Only the valid rows may appear here.',
      columns: ['SOW ID', 'Excel row', 'Case', 'Plant', 'Reporting Date & Slot', 'Trailer Number', 'Trailer Type', 'Lane 1', 'Lane 2', 'BA Name', 'Status'],
      rows: newRows.map((x) => {
        const r = rows.find((y) => this.sameData(x, y) && (y.valid ? y.sowId === x.sowId : true));
        return {
          cells: [x.sowId, r ? String(r.excelRow) : '-', r ? (r.valid ? r.key : `${r.key} (row with an error!)`) : '(no Excel row)', x.plant, x.reporting, x.trailerNumber, x.trailerType, x.lane1, x.lane2, x.baName, x.status],
          ok: !!r && r.valid,
          why: `SOW ${x.sowId} (${x.trailerNumber}, ${x.reporting}) was created ${r ? `from Excel row ${r.excelRow}, which has an error: ${r.what}` : 'but matches no row of the file'}`,
        };
      }),
    });

    // Per-row result.
    const resultRows: DashRow[] = rows.map((r) => {
      const err = inErrors.get(r);
      const t = r.data[c.trailer];
      if (r.valid) {
        return {
          cells: [String(r.excelRow), r.key, r.what, ...this.rowCells(r), 'SOW created, not in the errors file', r.sowId ? `SOW ${r.sowId}` : '(not created)', err ?? '-'],
          ok: !!r.sowId && !err,
          why: `valid row ${r.excelRow} (${t}, ${r.data[c.date]} ${r.data[c.slot]}): ${r.sowId ? `created as SOW ${r.sowId}` : 'NOT created'}${err ? `; in the errors file: "${err}"${!ownError(err) ? ` - only the columns left empty on purpose (${this.cfg.ignoredColumns.join(', ')}) are reported as required` : ''}` : ''}`,
        };
      }
      r.errorShown = err;
      // Created? A new SOW with the row's trailer, date and slot (the in-file duplicate of valid row 1 shares its data).
      const dupOf = r.key === 'dupTrailer' ? valid[0] : undefined;
      const created = newRows.filter((x) => (!dupOf || x.sowId !== dupOf.sowId) && this.sameData(x, r));
      const own = err === undefined ? undefined : ownError(err);
      const errOk = own !== undefined && !!r.error?.test(own);
      return {
        cells: [String(r.excelRow), r.key, r.what, ...this.rowCells(r), `Error matching ${r.error}`, created.length ? `CREATED: SOW ${created.map((x) => x.sowId).join(', ')}` : 'not created', err ?? '(row missing in the errors file)'],
        ok: errOk && !created.length,
        why: `row ${r.excelRow} (${r.what}): ${err === undefined ? 'not in the errors file' : errOk ? '' : `its own error "${own || '(none besides the required columns)'}" does not match ${r.error}`}${created.length ? `; it was CREATED (SOW ${created.map((x) => x.sowId).join(', ')})` : ''}`,
      };
    });
    sec.tables.push({
      title: '4. Every row of the upload file',
      formula: 'Valid rows: created exactly once (new SOW in the BA SOW List with the same Trailer Number, Reported Date and Slot) and not in the errors file. Rows with errors: in the errors file with their OWN error (other errors of the same row are allowed, e.g. a trailer type not serviced at the plant), and NOT created.',
      columns: ['Excel row', 'Case', 'What is wrong', 'Plant Code', 'Reported Date', 'Reporting Slot', 'Trailer Number', 'Lane 1', 'Lane 2', 'Driver Mobile', 'Expected', 'SOW List', 'Error in SOW_Upload_Errors'],
      rows: resultRows,
    });
    const created = valid.filter((v) => v.sowId).length;
    sec.tables.push({
      title: '5. SOW List count (BA, current month)',
      formula: 'Count after = count before + the valid rows created (rows with errors add nothing).',
      columns: ['Before', 'Valid rows created', 'Expected after', 'Shown after'],
      rows: [{ cells: [String(before), String(created), String(before + created), String(after)], ok: after === before + created, why: `SOW List count ${after}, expected ${before} + ${created}` }],
    });

    const unmatched = newRows.filter((x) => !valid.some((v) => v.sowId === x.sowId));
    sec.tables.push({
      title: '5a. New SOWs in the BA SOW List',
      formula: 'Every SOW that appeared after the upload (SOW IDs not in the list before) must be one of the valid rows.',
      columns: ['New SOWs', 'Valid rows', 'New SOWs matching no valid row'],
      rows: [{ cells: [short(newRows.map((x) => x.sowId)), short(valid.map((v) => v.sowId ?? `row ${v.excelRow}: not created`)), short(unmatched.map((x) => `${x.sowId} (${x.trailerNumber}, ${x.reporting})`))], ok: !unmatched.length, why: `SOWs created that match no valid row: ${short(unmatched.map((x) => `${x.sowId} (${x.trailerNumber} ${x.reporting})`))}` }],
    });

    // The created SOWs: stored with the data shown by the portal (Trailer Type, Driver), then validated like a form SOW.
    await this.step('BA: store the created SOWs (Trailer Type and Driver are filled by the portal) and validate them', () =>
      this.guard(sec, 'Created SOWs', async () => {
        this.newRows = newRows;
        this.fetched.length = 0;
        for (const v of valid.filter((x) => x.sowId)) await this.adopt(v, res?.message ?? '', newRows.find((x) => x.sowId === v.sowId));
        sec.tables.push({
          title: '3b. Vehicle and driver details taken from LF masters (SOW Preview of each created SOW)',
          formula: 'The upload file has only the Vehicle (Trailer) Number and the Driver Mobile. The SOW must get the Trailer Type and GPS of the vehicle, and the Driver Name, Licence No and DOB of the driver, from LF masters. Expected Trailer Type = the type the vehicle has in the earlier SOWs of the SOW List. A 91 + 10-digit mobile must be stored as the 10 digits.',
          columns: ['SOW ID', 'Excel row', 'Vehicle Number', 'Trailer Type expected', 'Trailer Type shown', 'Tracking', 'GPS Device', 'Driver Mobile uploaded', 'Mobile shown', 'Driver Name', 'Licence Number', 'Date of Birth'],
          rows: this.fetched,
        });
        for (const v of valid.filter((x) => x.sowId)) {
          await this.sow.continueAfter(ba, v.sowId!, 'SOW List details (Pending)', () => this.sow.expectDetails(ba, v.sowId!));
          await this.sow.continueAfter(ba, v.sowId!, 'SOW Preview (Pending)', () => this.sow.expectPreview(ba, v.sowId!));
        }
      }),
    );

    // Same valid rows again: every row overlaps the SOW just created -> errors, nothing created.
    await this.step('BA: upload the same valid rows again (they overlap the SOWs just created)', () =>
      this.guard(sec, 'Same rows again', async () => {
        const again = valid.filter((v) => v.sowId).map((v, i) => ({ ...v, excelRow: i + 2 }));
        if (!again.length) return;
        const f2 = await this.writeFile('SOW_Upload_TC22_again.xlsx', again);
        const b = await this.total(ba);
        const up = new SowUploadPage(this.sow.page(ba).page);
        await up.open();
        const r2 = await up.upload(f2, test.info().outputPath('downloads'));
        this.attachFile('SOW_Upload_Errors (same rows again)', r2.errorsFile);
        const a = await this.total(ba);
        const m = r2.errorsFile ? this.matchErrors(await readSheet(r2.errorsFile), again) : { byRow: new Map<UploadRow, string>(), unknown: [] };
        sec.tables.push({
          title: '6. Same valid rows uploaded again',
          formula: `Template instruction 8: the same trailer / driver cannot have two SOWs in overlapping slots, also with existing SOWs. Every row must come back with an error matching ${this.cfg.existingOverlapError}; nothing is created.`,
          columns: ['Excel row', 'Trailer Number', 'Reported Date', 'Reporting Slot', 'Error in SOW_Upload_Errors'],
          rows: [
            ...again.map((r) => {
              const e = m.byRow.get(r);
              return { cells: [String(r.excelRow), r.data[c.trailer], r.data[c.date], r.data[c.slot], e ?? '(not in the errors file)'], ok: !!e && this.cfg.existingOverlapError.test(ownError(e)), why: `row ${r.excelRow} (${r.data[c.trailer]}) uploaded again: ${e ?? 'no error returned'}` };
            }),
            { cells: ['SOW List count', `${b} (unchanged)`, '', '', String(a)], ok: a === b, why: `the SOW List count changed from ${b} to ${a}: the same rows were created again` },
          ],
        });
      }),
    );
    this.close(sec);
    this.uploaded = valid;
    this.invalid = bad;
  }

  uploaded: UploadRow[] = [];
  invalid: UploadRow[] = [];
  /** SOW IDs of the BA's SOW List before the first upload (current month). */
  private readonly beforeIds = new Set<string>();
  /** BA Name of the uploading BA (from its SOW List). */
  private baName = '';
  /** SOWs that appeared in the BA's SOW List after the uploads (list rows). */
  private newRows: SowListRow[] = [];
  /** Table 3b rows: what the portal took from LF masters for each created SOW. */
  private readonly fetched: DashRow[] = [];

  /** Builds the SOW record of an uploaded row from its data + what the portal filled (Trailer Type, Driver, BA Name). */
  private async adopt(v: UploadRow, message: string, listed: SowListRow | undefined): Promise<void> {
    const c = this.col;
    const p = this.sow.page('ba');
    // The driver name is not in the file: read from the SOW Preview of the BA. A new SOW is on the first page of the
    // default list; the Trailer Number search is used only when it is not.
    const sp = this.sow.page('ba');
    await sp.open();
    const l = this.list('ba');
    await l.resetFilters();
    let row = await sp.rowFor(v.sowId!, 5_000).catch(() => undefined);
    if (!row) {
      await l.trailerSearch().fill(v.data[c.trailer]);
      await l.applyFilters();
      row = await sp.rowFor(v.sowId!);
    }
    await row.locator('button[title="View"]').click();
    const dlg = p.page.getByRole('dialog').filter({ hasText: /SOW Preview/i }).last();
    await expect(dlg).toContainText(new RegExp(`SOW ID:\\s*${v.sowId}(?!\\d)`), { timeout: 15_000 });
    const pairs = await dlg.locator('p:has(strong)').evaluateAll((ps) =>
      ps.map((el) => {
        const label = (el.querySelector('strong')?.textContent ?? '').replace(/:\s*$/, '').trim();
        const all = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
        return [label, all.slice(all.indexOf(':') + 1).trim()] as [string, string];
      }),
    );
    const value = (label: string) => pairs.find(([x]) => x.toLowerCase() === label.toLowerCase())?.[1] ?? '';
    // Escape does not close the SOW Preview: click its Close button (else it covers the list for the next steps).
    await dlg.getByRole('button', { name: /^\s*close\s*$/i }).first().click().catch(() => p.page.keyboard.press('Escape'));
    await expect(dlg, 'the SOW Preview should close').toBeHidden({ timeout: 10_000 });
    const [y, m, d] = isoDate(v.data[c.date]).split('-');
    const driverName = value('Driver Name');
    const mobile = value('Mobile Number') || v.data[c.mobile];
    const rec: SowRecord = {
      sowId: v.sowId!,
      createdBy: this.sow.label('ba'),
      baLogin: ((await p.page.locator('.login_user_name').first().innerText().catch(() => '')) || '').replace(/\s+/g, ' ').trim(),
      baName: listed?.baName || undefined,
      plant: v.data[c.plant],
      trailerNumber: v.data[c.trailer],
      trailerType: listed?.trailerType || value('Trailer Type'),
      lane1: v.data[c.lane1],
      lane2: v.data[c.lane2],
      reportingDate: `${d}/${m}/${y}`,
      timeSlot: v.data[c.slot],
      driver: driverName ? `${driverName} - ${mobile}` : mobile,
      gpsDevice: [value('Tracking'), value('GPS Device')].filter(Boolean).join(' - ') || '(empty)',
      savedMessage: `Bulk upload, Excel row ${v.excelRow}: ${message}`,
      notes: [`Created by the bulk upload (Excel row ${v.excelRow}).`, `Trailer Type "${listed?.trailerType ?? value('Trailer Type')}" and Driver Name "${driverName || '-'}" are filled by the portal (not in the upload file).`],
      checks: [],
    };
    rec.entered = { plant: rec.plant, trailerNumber: rec.trailerNumber, trailerType: rec.trailerType, lane1: rec.lane1, lane2: rec.lane2, reportingDate: rec.reportingDate, timeSlot: rec.timeSlot, driver: rec.driver };
    const want10 = v.data[c.mobile].replace(/\D/g, '').slice(-10);
    rec.checks.push({ at: 'BA: SOW Preview', field: 'Driver Mobile (from the upload file)', expected: want10, shown: mobile, ok: mobile.replace(/\D/g, '').slice(-10) === want10 });
    // LF masters: Trailer Type and GPS from the vehicle, driver details from the driver.
    const typeWant = v.expectType || this.knownTypes.get(v.data[c.trailer].toUpperCase()) || '';
    const typeShown = value('Trailer Type');
    const tracking = value('Tracking');
    const gps = value('GPS Device');
    const licence = value('Licence Number');
    const dob = value('Date of Birth');
    const typeOk = !!typeShown && (!typeWant || norm(typeWant) === norm(typeShown));
    // GPS: a given vehicle without GPS must show none (empty / NA); one with GPS must show it (first word, e.g. "Sim").
    const gpsWant = v.expectGps ?? '';
    const noGps = /^none$/i.test(gpsWant);
    const gpsOk = noGps
      ? !gps || /^(NA|N\/A|-|none)$/i.test(gps)
      : gpsWant
        ? new RegExp(gpsWant.split(/\s+/)[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i').test(`${tracking} ${gps}`)
        : !!tracking;
    rec.checks.push(
      { at: 'BA: SOW Preview', field: 'Trailer Type (from LF masters)', expected: typeWant || 'filled', shown: typeShown || '(empty)', ok: typeOk },
      { at: 'BA: SOW Preview', field: 'Tracking / GPS (from LF masters)', expected: noGps ? 'no GPS device' : gpsWant || 'filled', shown: `${tracking || '(empty)'} / ${gps || '(empty)'}`, ok: gpsOk },
      { at: 'BA: SOW Preview', field: 'Driver Name, Licence No, DOB (from LF masters)', expected: 'filled', shown: `${driverName || '(empty)'} / ${licence || '(empty)'} / ${dob || '(empty)'}`, ok: !!driverName && !!licence && !!dob },
    );
    const mobOk = mobile.replace(/\D/g, '').slice(-10) === want10 && mobile.replace(/\D/g, '').length === 10;
    this.fetched.push({
      cells: [v.sowId!, String(v.excelRow), v.data[c.trailer], typeWant || '(no earlier SOW)', typeShown || '(empty)', tracking || '(empty)', gps || '(empty)', v.data[c.mobile], mobile || '(empty)', driverName || '(empty)', licence || '(empty)', dob || '(empty)'],
      ok: typeOk && gpsOk && !!driverName && !!licence && !!dob && mobOk,
      why: `SOW ${v.sowId}: ${[!typeOk && `Trailer Type "${typeShown || 'empty'}" (expected "${typeWant || 'filled'}")`, !gpsOk && `Tracking / GPS "${tracking} / ${gps}" (expected ${noGps ? 'no GPS device' : gpsWant || 'filled'})`, !driverName && 'Driver Name empty', !licence && 'Licence Number empty', !dob && 'Date of Birth empty', !mobOk && `mobile shown "${mobile}" (uploaded ${v.data[c.mobile]})`].filter(Boolean).join('; ')}`,
    });
    this.sow.adopt(rec);
    this.sow.note('sowId', `${v.sowId} (bulk upload, Excel row ${v.excelRow})`);
  }

  /** Operations Manager: the created SOWs are listed (Pending), the rows with errors are not. */
  async opsSeesUpload(): Promise<void> {
    const c = this.col;
    const sec: DashSection = { title: 'Operations Manager: uploaded SOWs listed, rows with errors not', login: this.sow.label('ops'), period: `Reported Date: ${this.schedule.date}`, month: this.schedule.date, tables: [] };
    await this.sow.openSow('ops');
    for (const v of this.uploaded.filter((x) => x.sowId)) await this.sow.continueAfter('ops', v.sowId!, 'SOW List details (Pending)', () => this.sow.expectDetails('ops', v.sowId!));
    await this.step('Operations Manager: SOW List (current month, every page): the uploaded SOWs only, no row with errors', () =>
      this.guard(sec, 'Rows with errors (Operations Manager)', async () => {
        const read = await this.readMonth('ops');
        // SOWs created by this test's uploads (not in the BA list before), as the Operations Manager sees them.
        // The Operations Manager sees every BA: only SOWs of this BA that were not there before the upload.
        const fresh = read.rows.filter((x) => !this.beforeIds.has(x.sowId) && (!this.baName || norm(x.baName) === norm(this.baName)));
        const ours = new Set(this.uploaded.map((v) => v.sowId).filter(Boolean));
        const rows: DashRow[] = this.uploaded.map((v) => {
          const hit = read.rows.find((x) => x.sowId === v.sowId);
          return { cells: [String(v.excelRow), v.key, v.data[c.trailer], v.sowId ? (hit ? `SOW ${v.sowId} listed (${hit.status})` : `SOW ${v.sowId} NOT listed`) : '(not created)'], ok: !!hit, why: `uploaded row ${v.excelRow} (SOW ${v.sowId ?? '-'}) is not in the Operations Manager SOW List` };
        });
        for (const r of this.invalid) {
          const dupOf = r.key === 'dupTrailer' ? this.uploaded[0]?.sowId : undefined;
          const hits = fresh.filter((x) => x.sowId !== dupOf && this.sameData(x, r));
          rows.push({ cells: [String(r.excelRow), r.key, r.data[c.trailer] || '(empty)', hits.length ? `LISTED: SOW ${hits.map((x) => x.sowId).join(', ')}` : 'not listed'], ok: !hits.length, why: `row ${r.excelRow} (${r.what}) is listed for the Operations Manager: SOW ${hits.map((x) => x.sowId).join(', ')}` });
        }
        const other = this.newRows.filter((x) => !ours.has(x.sowId));
        rows.push({ cells: ['-', 'Other new SOWs', '-', short(other.map((x) => `${x.sowId} (${x.trailerNumber})`))], ok: !other.length, why: `SOWs created by the upload that match no valid row: ${short(other.map((x) => x.sowId))}` });
        sec.tables.push({ title: '1. Operations Manager SOW List', formula: `The Operations Manager's SOW List of the current month is read once (${read.pages} page(s), ${read.total} SOWs): the uploaded SOWs are listed, and no SOW has the Trailer Number, Reported Date and Slot of a row with errors.`, columns: ['Excel row', 'Case', 'Trailer Number', 'Operations Manager SOW List'], rows });
      }),
    );
    this.close(sec);
  }

  /** Operations Manager: Reject (500 characters) / Approve / Update and Approve, like TC17; then validated as the OM. */
  async opsReview(): Promise<Record<string, string>> {
    const ids = this.uploaded.map((v) => v.sowId).filter((x): x is string => !!x);
    const [toReject, toApprove, toEdit] = ids;
    const finalStatus: Record<string, string> = {};
    if (toReject) {
      finalStatus[toReject] = 'Rejected';
      await this.sow.continueAfter('ops', toReject, 'Reject', () => this.sow.omReject(toReject, randomReason(500)));
    }
    if (toApprove) {
      finalStatus[toApprove] = 'Approved';
      await this.sow.continueAfter('ops', toApprove, 'Approve', () => this.sow.omApprove(toApprove));
    }
    if (toEdit) {
      finalStatus[toEdit] = 'Updated and Approved';
      await this.sow.continueAfter('ops', toEdit, 'Update and Approve', () => this.sow.omEditAndApprove(toEdit, String(sowConfig.fields.lane2.editValue)));
    }
    await this.sow.openSow('ops');
    for (const id of ids) await this.validate('ops', id, finalStatus[id]);
    return finalStatus;
  }

  async validate(who: 'ba' | 'ops', id: string, status: string): Promise<void> {
    await this.sow.continueAfter(who, id, 'SOW List details', () => this.sow.expectDetails(who, id, status));
    await this.sow.continueAfter(who, id, 'SOW Preview (View icon)', () => this.sow.expectPreview(who, id));
  }

  // ---------------- TC23: file-level negatives ----------------

  /** Rows that can never be created (Reported Date yesterday), so a file the portal wrongly accepts still creates nothing. */
  private pastRows(n: number): UploadRow[] {
    return Array.from({ length: n }, (_, i) => {
      const d = this.validData();
      d[this.col.date] = this.schedule.yesterday;
      return { excelRow: i + 2, key: `Past date ${i + 1}`, valid: false, what: 'Reported Date in the past', error: /past|date/i, data: d };
    });
  }

  async fileLevelNegatives(): Promise<void> {
    const ba = 'ba';
    const sec: DashSection = { title: 'File-level negatives', login: 'BA 1', period: '', month: '', tables: [] };
    await this.prepare();
    sec.period = `Today: ${this.schedule.today}`;
    sec.month = this.schedule.today;
    const tmplHeaders = await templateHeaders(this.template, this.cfg.sheet);
    const fe = this.cfg.fileErrors;
    const cases: { name: string; what: string; expect: RegExp; build: () => Promise<{ file: string; rows: UploadRow[] }>; allRowsInErrors?: boolean }[] = [
      { name: 'Wrong file type (.csv)', what: 'The same columns as a CSV file', expect: fe.wrongType, build: async () => { const rows = this.pastRows(2); const file = writeCsv(test.info().outputPath('SOW_Upload_TC23_wrong_type.csv'), tmplHeaders, rows.map((r) => r.data)); this.attachFile('Upload file - wrong type (.csv)', file); return { file, rows }; } },
      { name: 'Header changed', what: `"${this.col.plant}" renamed to "Plant" and "${this.col.trailer}" to "Trailer"`, expect: fe.wrongHeader, build: async () => { const rows = this.pastRows(2); return { file: await this.writeFile('SOW_Upload_TC23_wrong_header.xlsx', rows, { [this.col.plant]: 'Plant', [this.col.trailer]: 'Trailer' }), rows }; } },
      { name: 'Header only (no rows)', what: 'The template with no data row', expect: fe.empty, build: async () => ({ file: await this.writeFile('SOW_Upload_TC23_empty.xlsx', []), rows: [] }) },
      { name: `More than ${this.cfg.maxRows} rows`, what: `${this.cfg.maxRows + 1} rows (all dated yesterday)`, expect: fe.tooMany, build: async () => { this.usedTrailers.clear(); this.usedMobiles.clear(); const rows = this.pastRows(this.cfg.maxRows + 1); return { file: await this.writeFile('SOW_Upload_TC23_too_many.xlsx', rows), rows }; } },
      {
        name: 'Every row has an error',
        what: '5 rows, one error each (past date, plant, lanes, mobile, trailer)',
        expect: /.*/,
        allRowsInErrors: true,
        build: async () => {
          const keys = ['datePast', 'plantUnknown', 'sameLanes', 'mobileShort', 'trailerChars'];
          const base: UploadRow[] = [{ excelRow: 0, key: 'base', valid: true, what: '', data: this.validData() }, { excelRow: 0, key: 'base', valid: true, what: '', data: this.validData() }];
          const rows = keys.map((k, i) => {
            const ec = this.cfg.errorCases.find((x) => x.key === k)!;
            const d = this.errorData(k, base)!;
            return { excelRow: i + 2, key: k, valid: false, what: ec.what, error: ec.error, data: d } as UploadRow;
          });
          return { file: await this.writeFile('SOW_Upload_TC23_all_invalid.xlsx', rows), rows };
        },
      },
    ];
    this.usedTrailers.clear();
    const results: DashRow[] = [];
    for (const k of cases) {
      await this.step(`BA: upload - ${k.name}`, () =>
        this.guard(sec, k.name, async () => {
          const { file, rows } = await k.build();
          const before = await this.total(ba);
          const up = new SowUploadPage(this.sow.page(ba).page);
          await up.open();
          const res = await up.upload(file, test.info().outputPath('downloads'));
          const shot = await this.sow.page(ba).page.screenshot({ fullPage: true }).catch(() => undefined);
          if (shot) await test.info().attach(`Screen after the upload - ${k.name}`, { body: shot, contentType: 'image/png' });
          this.attachFile(`SOW_Upload_Errors - ${k.name}`, res.errorsFile);
          const after = await this.total(ba);
          let detail = '';
          let ok: boolean;
          if (k.allRowsInErrors) {
            const m = res.errorsFile ? this.matchErrors(await readSheet(res.errorsFile), rows) : { byRow: new Map<UploadRow, string>(), unknown: [] as string[] };
            const wrong = rows.filter((r) => !m.byRow.has(r) || !r.error!.test(ownError(m.byRow.get(r)!)));
            detail = rows.map((r) => `row ${r.excelRow} ${r.key}: ${m.byRow.get(r) ?? '(missing)'}`).join(' | ');
            ok = !!res.errorsFile && !wrong.length;
          } else {
            ok = k.expect.test(res.message) || (!!res.errorsFile && rows.length > 0);
            detail = res.errorsFile ? `errors file ${res.errorsFileName}` : '-';
          }
          results.push({
            cells: [k.name, k.what, String(k.expect), res.message || '(no message)', detail, `${before} -> ${after}`],
            ok: ok && after === before,
            why: `${k.name}: message "${res.message || '-'}"${ok ? '' : ` does not match ${k.expect}`}${after !== before ? `; the SOW List count changed ${before} -> ${after}` : ''}${detail && detail !== '-' ? `; ${detail}` : ''}`,
          });
        }),
      );
    }
    sec.tables.push({
      title: '1. File-level negatives',
      formula: 'Every file is refused with a message (or every row comes back in SOW_Upload_Errors), and the SOW List count does not change. Rows are dated yesterday, so a file wrongly accepted still creates nothing.',
      columns: ['Case', 'File', 'Expected message', 'Message shown', 'Errors file', 'SOW List count (before -> after)'],
      rows: results,
    });
    sec.tables.push(await this.templateTable('2. Download Template'));
    this.close(sec);
  }
}
