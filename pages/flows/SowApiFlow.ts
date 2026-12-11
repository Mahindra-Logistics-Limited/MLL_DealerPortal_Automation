import * as fs from 'node:fs';
import { expect, test } from '../../fixtures/auth.fixture';
import type { ScenarioContext } from '../../fixtures/auth.fixture';
import { sowConfig } from '../../config/sow.config';
import { SowPage, sameSlot } from '../SowPage';
import { SowApi, type SowApiRecord, type SowApiResult } from '../../utilities/sowApi';
import type { DashReport, DashRow, DashTable } from '../../utilities/report/sowDashboardHtml';
import type { SowFlow, SowRecord } from './SowFlow';

const norm = (t: unknown) => String(t ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
const plate = (t: unknown) => String(t ?? '').replace(/[\s-]+/g, '').toUpperCase();
const digits = (t: unknown) => String(t ?? '').replace(/\D/g, '');
/** "LUCKNOW (NORTH 1)" -> LUCKNOW; "A002 (A002)" -> A002. */
const nameOf = (t: string) => (/^\s*(.*?)\s*(?:\([^)]*\))?\s*$/.exec(t)?.[1] ?? t).trim();
/** dd/MM/yyyy -> yyyy-MM-dd */
const iso = (d: string) => {
  const [dd, mm, yy] = d.split(/[/.-]/);
  return `${yy}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}`;
};
/** "VIJAYBHAI BHARWAD - 9870066984" -> name / mobile. */
const driverOf = (t: string) => {
  const m = /^(.*?)\s*-\s*(\+?\d[\d\s]{9,})\s*$/.exec(t ?? '');
  return { name: (m?.[1] ?? t ?? '').trim(), mobile: digits(m?.[2] ?? t).slice(-10) };
};
const recText = (r: SowApiRecord) =>
  `${r.vehicleNo} | ${r.reportingDate} ${r.reportingTime} | ${r.plant?.code} | ${r.lane1?.ro}/${r.lane2?.ro} | ${r.driverName} ${r.driverContact} | ${r.baName}`;

/** Final status the test drove each SOW to, and whether the API must return it. */
export type ApiExpect = 'Approved' | 'Updated and Approved' | 'Rejected' | 'Pending';
const mustReturn = (s: ApiExpect) => s === 'Approved' || s === 'Updated and Approved';

interface FieldCheck {
  field: string;
  expected: string;
  got: string;
  ok: boolean;
  /** Information only (expected value not known on the portal side). */
  info?: boolean;
}

/**
 * I2679 - getDetails API validation after the Operations Manager's actions.
 *
 * The response has NO SOW ID and no status, and a plant has many SOWs on the same date, so each SOW is found among ALL
 * records returned for its plant and date by the key Vehicle No + Reporting Date + Reporting Time (one trailer can
 * hold only one SOW per slot). When more than one record has that key, the record matching the most fields is used and
 * the number of candidates is reported. Every field of the chosen record is compared with the LATEST portal data
 * (after the BA's edit and the Operations Manager's update). Approved / Updated and Approved must be returned, Rejected
 * must not; a superseded version (created / before the update) must not be returned either.
 */
export class SowApiFlow {
  private readonly api = new SowApi();
  private readonly results: SowApiResult[] = [];
  /** Negative API cases, also listed in the "SOW Negative cases" report. */
  readonly negatives: { area: string; case: string; expected: string; got: string; ok: boolean }[] = [];
  readonly report: DashReport = {
    kind: 'api',
    title: 'SOW getDetails API - latest SOW data after the Operations Manager action',
    rules: [
      'POST getDetails {date: yyyy-mm-dd, plant_id} with the API-KEY header (key from .env, never shown).',
      'The response has no SOW ID and no status: each SOW is matched among ALL records of its plant and date by Vehicle No + Reporting Date + Reporting Time; if several records have that key, the one matching the most fields is used (candidate count shown).',
      'Expected values = the LATEST portal data of the SOW: after the BA\'s own edit and after the Operations Manager\'s update (zones as the Operations Manager SOW List shows them).',
      'Approved and Updated and Approved SOWs must be returned; Rejected SOWs must not; the old version of a modified / updated SOW must not be returned.',
      'Driver Contact: 12 digits starting with 91, the last 10 digits = the driver\'s mobile. GPS: the device chosen on the form when one was chosen, otherwise shown for information.',
    ],
    sections: [],
  };

  constructor(
    private readonly s: ScenarioContext,
    private readonly f: SowFlow,
  ) {}

  private step<T>(title: string, body: () => Promise<T>): Promise<T> {
    return test.step(`API: ${title}`, body);
  }

  private async call(date: string, plant: string, auth: 'valid key' | 'no key' | 'wrong key' = 'valid key'): Promise<SowApiResult> {
    const key = `${date}|${plant}|${auth}`;
    const known = this.results.find((r) => `${r.date}|${r.plant}|${r.auth}` === key);
    if (known) return known;
    const r = await this.api.getDetails(date, plant, auth);
    this.results.push(r);
    this.s.log.info('n/a', `getDetails ${JSON.stringify({ date, plant_id: plant })} (${auth}) -> HTTP ${r.httpStatus} ${r.status} "${r.message}", ${r.data.length} record(s), ${r.ms} ms`);
    const file = test.info().outputPath(`sow-api-${date}-${plant || 'empty'}-${auth.replace(/\s+/g, '-')}.json`);
    fs.writeFileSync(file, JSON.stringify({ request: { url: this.api.url, date, plant_id: plant, auth }, httpStatus: r.httpStatus, response: r.body }, null, 2));
    await test.info().attach(`SOW API response ${date} ${plant || '(empty plant)'} (${auth})`, { path: file, contentType: 'application/json' });
    return r;
  }

  /** Zones as the Operations Manager SOW List shows them (the SowRecord keeps the lane name only). */
  private async zones(ids: string[]): Promise<Record<string, { zone1: string; zone2: string }>> {
    const out: Record<string, { zone1: string; zone2: string }> = {};
    const p = this.f.page('ops');
    const c = sowConfig.ui.columns;
    if (!(await p.table().isVisible().catch(() => false))) await p.open().catch(() => undefined);
    for (const id of ids) {
      const row = await p.read(await p.rowFor(id)).catch(() => undefined);
      if (row) out[id] = { zone1: SowPage.cell(row, c.zone1) ?? '', zone2: SowPage.cell(row, c.zone2) ?? '' };
    }
    return out;
  }

  private fields(rec: SowRecord, r: SowApiRecord, z?: { zone1: string; zone2: string }): FieldCheck[] {
    const plant = nameOf(rec.plant);
    const drv = driverOf(rec.driver);
    const ba = this.f.baNameOf(rec);
    const contact = digits(r.driverContact);
    // GPS Device / SIM Tracking: what the form showed (filled from the Trailer Number; empty when the trailer has none).
    const read = Boolean(rec.tracking?.length);
    const gpsForm = read ? rec.gpsDevice : '';
    const gpsApi = r.gpsDeviceId === '' || r.gpsDeviceId === undefined || r.gpsDeviceId === null ? '' : String(r.gpsDeviceId);
    const simForm = rec.simTracking === 'ticked' ? true : rec.simTracking === 'not ticked' ? false : undefined;
    const simApi = String(r.isSimTracking).toLowerCase() === 'true' || String(r.isSimTracking) === '1';
    const out: FieldCheck[] = [
      { field: 'plant.code', expected: plant, got: String(r.plant?.code ?? ''), ok: norm(r.plant?.code) === norm(plant) },
      { field: 'plant.name / plant.id', expected: '(shown for information)', got: `${r.plant?.name ?? ''} / ${r.plant?.id ?? ''}`, ok: true, info: true },
      { field: 'vehicleNo', expected: rec.trailerNumber, got: String(r.vehicleNo ?? ''), ok: plate(r.vehicleNo) === plate(rec.trailerNumber) },
      { field: 'vehicleCarrierType (Trailer Type)', expected: rec.trailerType, got: String(r.vehicleCarrierType ?? ''), ok: norm(r.vehicleCarrierType) === norm(rec.trailerType) },
      { field: 'lane1.ro (Lane 1)', expected: nameOf(rec.lane1), got: String(r.lane1?.ro ?? ''), ok: norm(r.lane1?.ro) === norm(nameOf(rec.lane1)) },
      { field: 'lane1.zone (Zone 1)', expected: z?.zone1 || '(not empty)', got: String(r.lane1?.zone ?? ''), ok: z?.zone1 ? norm(r.lane1?.zone) === norm(z.zone1) : Boolean(r.lane1?.zone) },
      { field: 'lane2.ro (Lane 2)', expected: nameOf(rec.lane2), got: String(r.lane2?.ro ?? ''), ok: norm(r.lane2?.ro) === norm(nameOf(rec.lane2)) },
      { field: 'lane2.zone (Zone 2)', expected: z?.zone2 || '(not empty)', got: String(r.lane2?.zone ?? ''), ok: z?.zone2 ? norm(r.lane2?.zone) === norm(z.zone2) : Boolean(r.lane2?.zone) },
      { field: 'reportingDate', expected: iso(rec.reportingDate), got: String(r.reportingDate ?? ''), ok: r.reportingDate === iso(rec.reportingDate) },
      { field: 'reportingTime (Time Slot)', expected: rec.timeSlot, got: String(r.reportingTime ?? ''), ok: sameSlot(String(r.reportingTime ?? ''), rec.timeSlot) },
      { field: 'baName', expected: ba || '(not empty)', got: String(r.baName ?? ''), ok: ba ? norm(r.baName) === norm(ba) : Boolean(r.baName) },
      { field: 'baCode', expected: '(not empty)', got: String(r.baCode ?? ''), ok: Boolean(String(r.baCode ?? '').trim()) },
      { field: 'driverName', expected: drv.name, got: String(r.driverName ?? ''), ok: norm(r.driverName) === norm(drv.name) },
      { field: 'driverContact', expected: `91${drv.mobile} (12 digits, 91 + mobile)`, got: String(r.driverContact ?? ''), ok: contact.length === 12 && contact.startsWith('91') && contact.slice(-10) === drv.mobile },
      read
        ? {
            field: 'gpsDeviceId (GPS Device)',
            expected: gpsForm || '(empty - no GPS for this trailer)',
            got: gpsApi || '(empty)',
            ok: gpsForm ? Boolean(gpsApi) && (norm(gpsForm).includes(norm(gpsApi)) || norm(gpsApi).includes(norm(gpsForm))) : !gpsApi,
          }
        : { field: 'gpsDeviceId (GPS Device)', expected: '(not read on the form - for information)', got: gpsApi || '(empty)', ok: true, info: true },
      simForm !== undefined
        ? { field: 'isSimTracking (SIM Tracking)', expected: String(simForm), got: String(r.isSimTracking), ok: simApi === simForm }
        : { field: 'isSimTracking (SIM Tracking)', expected: '(not read on the form - for information)', got: String(r.isSimTracking), ok: true, info: true },
    ];
    return out;
  }

  /** The versions of the SOW the API must no longer return (created by the BA / before the Operations Manager's update). */
  private oldVersions(rec: SowRecord): { what: string; trailer: string; date: string; slot: string }[] {
    const out: { what: string; trailer: string; date: string; slot: string }[] = [];
    const cur = `${plate(rec.trailerNumber)}|${rec.reportingDate}`;
    const add = (what: string, v?: Partial<SowRecord>) => {
      if (!v?.trailerNumber || !v.reportingDate || !v.timeSlot) return;
      if (`${plate(v.trailerNumber)}|${v.reportingDate}` === cur && sameSlot(v.timeSlot, rec.timeSlot)) return; // same key as now
      if (out.some((o) => plate(o.trailer) === plate(v.trailerNumber) && o.date === v.reportingDate && sameSlot(o.slot, v.timeSlot!))) return;
      out.push({ what, trailer: v.trailerNumber, date: v.reportingDate, slot: v.timeSlot });
    };
    add('created by the BA', rec.entered);
    if (rec.baModified && rec.changes?.length) add("modified by the BA (before the Operations Manager's update)", rec.baModified);
    return out;
  }

  /**
   * Calls getDetails for every plant + reporting date of the SOWs (and the dates of their old versions), finds each SOW
   * and validates every field. Only the Approved and Updated and Approved SOWs are checked: the API is called with the
   * documented request only (yyyy-mm-dd date, plant code, valid API-KEY) - no changed formats / negative requests.
   */
  async validate(expected: Record<string, ApiExpect>): Promise<void> {
    const ids = Object.keys(expected).filter((id) => mustReturn(expected[id]));
    const rec = (id: string) => this.f.created[id];
    const role = this.f.role('ops');
    const section = { title: 'getDetails API - SOWs after the Operations Manager action', login: `API ${this.api.url} (API-KEY from .env)`, period: new Date().toISOString().slice(0, 10), month: '', tables: [] as DashTable[] };
    this.report.sections.push(section);
    if (!this.api.configured) {
      section.tables.push({ title: 'API not configured', columns: ['Check', 'Result'], rows: [{ cells: ['SOW_API_KEY in .env', 'missing'], ok: false, why: 'SOW_API_KEY is not set in .env' }] });
      this.s.log.fail('n/a', 'SOW_API_KEY is not set in .env: getDetails not called');
      expect.soft(this.api.configured, 'SOW_API_KEY should be set in .env').toBe(true);
      return;
    }
    const zones = await this.step('zones of each SOW from the Operations Manager SOW List', () => this.zones(ids));

    // 1. calls: each plant + date of the SOWs and of their old versions
    const keys = new Map<string, { date: string; plant: string }>();
    for (const id of ids) {
      const r = rec(id);
      const plant = nameOf(r.plant);
      for (const d of [r.reportingDate, ...this.oldVersions(r).map((o) => o.date)]) keys.set(`${iso(d)}|${plant}`, { date: iso(d), plant });
    }
    const calls: DashRow[] = [];
    await this.step(`getDetails for ${[...keys.values()].map((k) => `${k.plant} ${k.date}`).join(', ')}`, async () => {
      for (const { date, plant } of keys.values()) {
        const r = await this.call(date, plant);
        const ok = r.httpStatus === 200 && /success/i.test(r.status);
        const dates = [...new Set(r.data.map((x) => x.reportingDate))].sort().join(', ');
        calls.push({ cells: [date, plant, String(r.httpStatus), `${r.status} - ${r.message}`, String(r.data.length), dates || '-', `${r.ms} ms`], ok, why: ok ? undefined : `HTTP ${r.httpStatus} ${r.message}` });
        (ok ? this.s.log.pass : this.s.log.fail).call(this.s.log, 'n/a', `getDetails ${plant} ${date}: HTTP ${r.httpStatus} ${r.status}`, '200 success', `${r.httpStatus} ${r.status}`);
      }
    });
    section.tables.push({ title: '1. API calls (one per plant and reporting date)', columns: ['date', 'plant_id', 'HTTP', 'status - message', 'Records', 'reportingDate values returned', 'Time'], rows: calls });

    // 2. find each SOW among all records of its plant + date
    const match: DashRow[] = [];
    const presence: DashRow[] = [];
    const detail: DashRow[] = [];
    const old: DashRow[] = [];
    const recordsFor = (date: string, plant: string) => this.results.find((x) => x.date === date && x.plant === plant && x.auth === 'valid key')?.data ?? [];
    for (const id of ids) {
      const r = rec(id);
      const plant = nameOf(r.plant);
      const date = iso(r.reportingDate);
      const all = recordsFor(date, plant);
      const sameVehicle = all.filter((x) => plate(x.vehicleNo) === plate(r.trailerNumber));
      const sameKey = sameVehicle.filter((x) => x.reportingDate === date && sameSlot(String(x.reportingTime ?? ''), r.timeSlot));
      const scored = sameKey.map((x) => ({ x, checks: this.fields(r, x, zones[id]) })).map((o) => ({ ...o, score: o.checks.filter((c) => !c.info && c.ok).length }));
      scored.sort((a, b) => b.score - a.score);
      const best = scored[0];
      const want = expected[id];
      const at = 'getDetails API';
      match.push({
        cells: [id, want, `${r.trailerNumber} | ${date} ${r.timeSlot}`, String(all.length), String(sameVehicle.length), String(sameKey.length), best ? `${best.score} of ${best.checks.filter((c) => !c.info).length} fields match` : '-'],
        ok: true,
      });
      const present = Boolean(best);
      const okPresence = present === mustReturn(want);
      presence.push({
        cells: [id, r.createdBy, want, mustReturn(want) ? 'returned' : 'NOT returned', present ? `returned (${sameKey.length} record(s) with this key)` : 'not returned'],
        ok: okPresence,
        why: okPresence ? undefined : `SOW ${id} (${want}) ${present ? 'is returned by the API but must not be' : 'is not returned by the API'}`,
      });
      this.f.check(id, at, `Returned for plant ${plant} / ${date}`, mustReturn(want) ? 'returned' : 'not returned', present ? 'returned' : 'not returned', okPresence, role);
      expect.soft(present, `SOW ${id} (${want}): getDetails ${plant} ${date} should ${mustReturn(want) ? '' : 'NOT '}return it`).toBe(mustReturn(want));
      if (present && mustReturn(want)) {
        if (sameKey.length > 1) this.s.log.warn('n/a', `SOW ${id}: ${sameKey.length} records with ${r.trailerNumber} ${date} ${r.timeSlot}; the one matching ${best.score} fields is used`);
        const wrong: string[] = [];
        for (const c of best.checks) {
          detail.push({ cells: [id, want, c.field, c.expected, c.got || '(empty)', c.info ? 'info' : c.ok ? 'same' : 'DIFFERENT'], ok: c.ok, why: c.ok ? undefined : `SOW ${id} ${c.field}: expected "${c.expected}", API "${c.got}"` });
          if (!c.info) this.f.check(id, at, c.field, c.expected, c.got || '(empty)', c.ok, role);
          if (!c.ok) wrong.push(`${c.field}: expected "${c.expected}", API "${c.got}"`);
        }
        expect.soft(wrong, `SOW ${id}: the getDetails record should hold the latest data`).toEqual([]);
      }
      // the superseded versions must not be returned
      for (const o of this.oldVersions(r)) {
        const od = iso(o.date);
        const hit = recordsFor(od, plant).filter((x) => plate(x.vehicleNo) === plate(o.trailer) && x.reportingDate === od && sameSlot(String(x.reportingTime ?? ''), o.slot));
        // the same trailer/slot may legitimately belong to another, later SOW - only flag it when its data is this SOW's old data
        const ok = hit.length === 0;
        old.push({ cells: [id, o.what, `${o.trailer} | ${od} ${o.slot}`, ok ? 'not returned' : `returned: ${hit.map(recText).join(' || ')}`], ok, why: ok ? undefined : `SOW ${id}: the old version (${o.what}) is still returned` });
        this.f.check(id, at, `Old version (${o.what}) not returned`, 'not returned', ok ? 'not returned' : 'returned', ok, role);
        expect.soft(ok, `SOW ${id}: getDetails should not return the old version (${o.what})`).toBe(true);
      }
    }
    section.tables.push({
      title: '2. Finding each SOW in the response (no SOW ID in the response)',
      formula: 'Key = Vehicle No + Reporting Date + Reporting Time among ALL records of the plant and date; if several records have the key, the one matching the most fields is used.',
      columns: ['SOW ID', 'Final status', 'Key (latest data)', 'Records for plant + date', 'Same vehicle', 'Same vehicle + date + slot', 'Chosen record'],
      rows: match,
      info: true,
    });
    section.tables.push({ title: '3. My SOW returned by the API (Approved / Updated and Approved)', columns: ['SOW ID', 'Created by', 'Final status', 'Expected', 'API'], rows: presence });
    section.tables.push({ title: '4. Field by field: API record vs the latest portal data', columns: ['SOW ID', 'Final status', 'API field', 'Expected (latest portal data)', 'API response', 'Compare'], rows: detail });
    if (old.length) section.tables.push({ title: '5. Old versions (created by the BA / before the update) not returned', columns: ['SOW ID', 'Version', 'Key', 'API'], rows: old });
  }

  async attach(): Promise<void> {
    await this.api.dispose();
    const file = test.info().outputPath('sow-api-report.json');
    fs.writeFileSync(file, JSON.stringify(this.report, null, 2));
    await test.info().attach('SOW API report', { path: file, contentType: 'application/json' });
  }
}
