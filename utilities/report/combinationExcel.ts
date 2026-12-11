import * as fs from 'node:fs';
import * as path from 'node:path';
import ExcelJS from 'exceljs';
import type { LogEntry } from '../logger';
import { GPS_LABEL, describeCombo, type ComboResult, type VehicleField } from '../../pages/flows/IndentAssignmentCombinations';

export interface CombinationReportContext {
  title: string;
  company: string;
  role: string;
  environment: string;
  /** label -> value rows for the "Test Data" sheet (never put passwords or tokens here). */
  testData: [string, string][];
  /** 'none': the service has no Vehicle field (Own Power). */
  vehicleField?: VehicleField;
  /** Indent data common to every combination (label -> value), shown as columns on the "Combinations" sheet. */
  common?: [string, string][];
  /** The BA / Driver / GPS device / Vehicle used when the field is "Given". */
  values?: { baName: string; driverName: string; gpsDevice: string; vehicle: string };
  /** Every step the run logged (the console output), written to the "Execution Log" sheet. */
  log?: LogEntry[];
}

const RED = 'FFB71C1C';
const GREEN = 'FFC8E6C9';
const BAD = 'FFFFCDD2';
const AMBER = 'FFFFF3CD';
const GREY = 'FFF2F2F2';
const TEXT_GREEN = 'FF1B5E20';
const TEXT_RED = 'FFC62828';

const given = (v: boolean) => (v ? 'Given' : 'Not given');

function styleHeader(row: ExcelJS.Row): void {
  row.eachCell((c) => {
    c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: RED } };
    c.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    c.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };
  });
  row.height = 32;
}

/** Writes the combination results workbook and returns its path. */
export async function writeCombinationWorkbook(results: ComboResult[], ctx: CombinationReportContext, folder: string): Promise<string> {
  const sorted = [...results].sort((a, b) => a.combo.no - b.combo.no);
  const wb = new ExcelJS.Workbook();
  wb.creator = 'QA Automation';
  wb.created = new Date();

  // ------------------------------------------------------------- Summary
  const sum = wb.addWorksheet('Summary', { views: [{ showGridLines: false }] });
  sum.columns = [{ width: 38 }, { width: 70 }];
  sum.addRow([ctx.title]).font = { bold: true, size: 16, color: { argb: RED } };
  sum.addRow([]);
  const passed = sorted.filter((r) => r.status === 'PASS').length;
  const created = sorted.filter((r) => r.indentId).length;
  const blocked = sorted.filter((r) => r.validationMessage && !r.indentId).length;
  const info: [string, string | number][] = [
    ['Company / role', `${ctx.company} - ${ctx.role}`],
    ['Environment', ctx.environment],
    ['Executed on', new Date().toLocaleString('en-GB', { timeZone: 'Asia/Kolkata' }) + ' (IST)'],
    ['Combinations tested', sorted.length],
    ['PASS', passed],
    ['FAIL', sorted.length - passed],
    ['Indents created (have Indent ID, LR and Trip)', created],
    ['Blocked at Next by the portal (no indent)', blocked],
  ];
  for (const [k, v] of info) {
    const r = sum.addRow([k, v]);
    r.getCell(1).font = { bold: true };
    if (k === 'PASS') r.getCell(2).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: GREEN } };
    if (k === 'FAIL' && sorted.length - passed > 0) r.getCell(2).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BAD } };
    r.getCell(2).alignment = { horizontal: 'left' };
  }
  sum.addRow([]);
  sum.addRow(['What is being tested']).font = { bold: true, size: 12, color: { argb: RED } };
  const noVehicle = ctx.vehicleField === 'none';
  const rules = noVehicle ? [
    'This service (Own Power) has NO Vehicle Number dropdown in Create Indent (only an optional free-text "Vehicle No" box, left empty), so Vehicle is not mandatory. BA, Driver and GPS are optional (GPS: Not given / GPS Device / SIM Tracking).',
    'Rule 1 - No Vehicle dropdown may be offered; Driver alone is allowed (no "select a vehicle" message at Next). Every combination creates the indent.',
    'Rule 2 - View LR Details shows the indent data, and the view icon shows the BA / Driver / GPS that were given (nothing given: no icon).',
    'Rule 3 - Driver given: after Submit only the Driver validation (ULIP "Licence Validity") is run. A "ULIP Validation Failed" popup must be triggered only when that check is not valid; its text is recorded with its colour on the "ULIP Popup" sheet.',
    'Rule 4 - Driver not given: no ULIP check and no ULIP popup.',
    'Status PASS = the portal behaved as the rule says. FAIL = it did not (see the "Issues" column of the Results sheet).',
  ] : [
    'BA, Driver, GPS and Vehicle are optional when an indent is created. Each is either Given or Not given (GPS: Not given / GPS Device / SIM Tracking).',
    'Rule 1 - Vehicle without Driver, or Driver without Vehicle: the portal stops at Next and shows "Please select a driver for the vehicle or remove the vehicle" / "Please select a vehicle for the driver or remove the driver". No indent is created.',
    'Rule 2 - All details given (BA + Driver + GPS or SIM + Vehicle): the indent is created and the view icon IS shown in View LR Details with the BA, Driver, Vehicle No and GPS device that were given (SIM Tracking: no device).',
    'Rule 3 - Nothing given: the indent is created, nothing is assigned (no icon).',
    'Rule 4 - Anything in between: the indent is created and the view icon IS shown, listing only the details that were given.',
    'Rule 5 - Driver and Vehicle both given: after Submit the server runs the 12 ULIP checks. A "ULIP Validation Failed" popup must be triggered only when a check is NOT valid (red lines = the failed checks); its text is recorded with its colour on the "ULIP Popup" sheet. Driver / Vehicle not given: no ULIP check, no popup.',
    'Status PASS = the portal behaved as the rule says. FAIL = it did not (see the "Issues" column of the Results sheet).',
  ];
  for (const t of rules) {
    const r = sum.addRow([t]);
    sum.mergeCells(`A${r.number}:B${r.number}`);
    r.alignment = { wrapText: true, vertical: 'top' };
    r.height = 34;
  }

  // ------------------------------------------------------------- Combinations (test data + outcome, one row per combination)
  const cb = wb.addWorksheet('Combinations', { views: [{ state: 'frozen', xSplit: 2, ySplit: 1 }] });
  const common = ctx.common ?? [];
  const v = ctx.values;
  const ccols: [string, number][] = [
    ['Test ID', 10], ['Combination', 34], ['Status', 9], ['Indent ID', 12], ['LR Number', 14], ['Trip Number', 14],
    ...common.map(([k]) => [k, 20] as [string, number]),
    ['BA given', 30], ['Driver given', 26], ['GPS given', 24], ['Vehicle given', 18],
    ['Message at Next', 40], ['ULIP checks (server)', 16], ['ULIP Failed popup', 16], ['ULIP result', 44],
    ['View icon (expected / actual)', 22], ['Result', 50],
  ];
  cb.columns = ccols.map(([header, width]) => ({ header, width }));
  styleHeader(cb.getRow(1));
  for (const r of sorted) {
    const c = r.combo;
    const u = r.ulip;
    const validCount = u.serverChecks.filter((x) => x.isValid).length;
    const gpsVal = c.gps === 'gps' ? `GPS Device: ${v?.gpsDevice ?? r.selected.gps}` : c.gps === 'sim' ? 'SIM Tracking' : '-';
    const row = cb.addRow([
      c.id, describeCombo(c), r.status, r.indentId || '-', r.lrNumber || '-', r.tripNumber || '-',
      ...common.map(([, val]) => val),
      c.ba ? v?.baName ?? r.selected.ba : '-', c.driver ? v?.driverName ?? r.selected.driver : '-', gpsVal,
      c.vehicleField === 'none' ? 'No Vehicle field' : c.vehicle ? v?.vehicle ?? r.selected.vehicle : '-',
      r.validationMessage || '-',
      u.serverChecks.length ? `${validCount}/${u.serverChecks.length} valid` : u.expected ? 'not seen' : 'not run',
      u.popupShown ? (/fail/i.test(u.headline) ? 'TRIGGERED' : `Shown: ${u.headline}`) : 'Not triggered',
      r.checklist || '-',
      `${r.iconExpected} / ${r.iconActual || '-'}`,
      r.status === 'PASS' ? r.actual : r.issues.join(' | ') || r.actual,
    ]);
    row.alignment = { vertical: 'top', wrapText: true };
    row.eachCell({ includeEmpty: true }, (cell) => (cell.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } }));
    const st = row.getCell(3);
    st.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    st.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: r.status === 'PASS' ? TEXT_GREEN : TEXT_RED } };
    st.alignment = { horizontal: 'center', vertical: 'top' };
    const base = 6 + common.length;
    const ulipCell = row.getCell(base + 6);
    if (u.serverChecks.length) ulipCell.font = { bold: true, color: { argb: validCount === u.serverChecks.length ? TEXT_GREEN : TEXT_RED } };
    const popCell = row.getCell(base + 7);
    if (u.popupShown && /fail/i.test(u.headline)) popCell.font = { bold: true, color: { argb: TEXT_RED } };
    else if (u.serverChecks.length) popCell.font = { bold: true, color: { argb: TEXT_GREEN } };
    row.getCell(ccols.length).font = { color: { argb: r.status === 'PASS' ? TEXT_GREEN : TEXT_RED } };
  }
  cb.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: ccols.length } };

  // ------------------------------------------------------------- Results
  const ws = wb.addWorksheet('Results', { views: [{ state: 'frozen', xSplit: 2, ySplit: 1 }] });
  const cols: [string, number][] = [
    ['Test ID', 10], ['Combination tested', 34],
    ['BA', 11], ['Driver', 11], ['GPS', 14], ['Vehicle', 11],
    ['Expected result', 46], ['Actual result', 52], ['Status', 9],
    ['Indent ID', 12], ['LR Number', 14], ['Trip Number', 14],
    ['Validation message shown at Next', 44],
    ['ULIP Validation checklist after Submit', 45],
    ['View icon - expected', 15], ['View icon - actual', 15],
    ['Icon shows: BA', 28], ['Icon shows: Vehicle No', 16], ['Icon shows: Driver', 24], ['Icon shows: GPS Device', 18],
    ['Actions shown on the LR row', 24],
    ['Selected on the form: BA', 30], ['Selected on the form: Driver', 26], ['Selected on the form: GPS', 22], ['Selected on the form: Vehicle', 18],
    ['Issues found', 50], ['Duration (sec)', 10], ['Started at (IST)', 20], ['Screenshot file', 50],
  ];
  ws.columns = cols.map(([header, width]) => ({ header, width }));
  styleHeader(ws.getRow(1));
  for (const r of sorted) {
    const c = r.combo;
    const row = ws.addRow([
      c.id, describeCombo(c),
      given(c.ba), given(c.driver), GPS_LABEL[c.gps], c.vehicleField === 'none' ? 'No dropdown' : given(c.vehicle),
      r.expected, r.actual, r.status,
      r.indentId || '-', r.lrNumber || '-', r.tripNumber || '-',
      r.validationMessage || '-',
      r.checklist || '-',
      r.iconExpected, r.iconActual || '-',
      r.iconDetails.ba || '-', r.iconDetails.vehicle || '-', r.iconDetails.driver || '-', r.iconDetails.gps || '-',
      r.rowActions || '-',
      r.selected.ba, r.selected.driver, r.selected.gps, r.selected.vehicle,
      r.issues.join(' | ') || '-', r.durationSec,
      new Date(r.startedAt).toLocaleString('en-GB', { timeZone: 'Asia/Kolkata' }),
      r.evidence || '-',
    ]);
    row.alignment = { vertical: 'top', wrapText: true };
    row.eachCell((cell) => (cell.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } }));
    const status = row.getCell(9);
    status.font = { bold: true };
    status.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: r.status === 'PASS' ? GREEN : BAD } };
    status.alignment = { horizontal: 'center', vertical: 'top' };
    // Given / Not given cells: soft colours so the combination can be read at a glance.
    for (const col of [3, 4, 6]) row.getCell(col).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: row.getCell(col).value === 'Given' ? AMBER : GREY } };
    row.getCell(5).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: c.gps === 'none' ? GREY : AMBER } };
  }
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };

  // ------------------------------------------------------------- ULIP Popup
  // One row per line of text in the ULIP popup, coloured as on screen. When no popup was triggered, one row per check the server ran.
  const up = wb.addWorksheet('ULIP Popup', { views: [{ state: 'frozen', ySplit: 1 }] });
  const ucols: [string, number][] = [
    ['Test ID', 10], ['Combination', 34], ['Indent ID', 11], ['ULIP expected', 12], ['Popup triggered', 14], ['Popup headline', 34],
    ['Line #', 7], ['Text in the popup', 46], ['Colour on screen', 14], ['Text colour (rgb)', 20], ['Icon colour (rgb)', 20],
    ['Server: check', 36], ['Server: result', 14],
  ];
  up.columns = ucols.map(([header, width]) => ({ header, width }));
  styleHeader(up.getRow(1));
  const border = { top: { style: 'thin' as const }, left: { style: 'thin' as const }, bottom: { style: 'thin' as const }, right: { style: 'thin' as const } };
  for (const r of sorted.filter((x) => x.indentId)) {
    const u = r.ulip;
    const base = [r.combo.id, describeCombo(r.combo), r.indentId, u.expected ? 'Yes' : 'No', u.popupShown ? 'YES' : 'No', u.headline || (u.popupShown ? '-' : '(no popup)')];
    const add = (vals: (string | number)[], colour?: string, serverValid?: boolean) => {
      const row = up.addRow([...base, ...vals]);
      row.alignment = { vertical: 'top', wrapText: true };
      row.eachCell({ includeEmpty: true }, (c) => (c.border = border));
      if (colour === 'Green' || colour === 'Red') {
        const argb = colour === 'Green' ? TEXT_GREEN : TEXT_RED;
        row.getCell(8).font = { bold: true, color: { argb } };
        row.getCell(9).font = { bold: true, color: { argb: 'FFFFFFFF' } };
        row.getCell(9).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb } };
      }
      if (serverValid !== undefined) row.getCell(13).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: serverValid ? GREEN : BAD } };
      if (u.popupShown) row.getCell(5).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: /fail/i.test(u.headline) ? BAD : AMBER } };
    };
    if (u.popupShown) {
      u.lines.forEach((l, i) => {
        const server = u.serverChecks.find((s) => l.text.toLowerCase().includes(s.title.toLowerCase()));
        add([i + 1, l.text, l.colour, l.textRgb, l.iconRgb || '-', server ? server.title : '-', server ? (server.isValid ? 'Valid' : `NOT valid${server.subTitle ? `: ${server.subTitle}` : ''}`) : '-'], l.colour, server?.isValid);
      });
    } else if (u.serverChecks.length) {
      u.serverChecks.forEach((s, i) => add([i + 1, '(no popup)', '-', '-', '-', s.title, s.isValid ? 'Valid' : `NOT valid${s.subTitle ? `: ${s.subTitle}` : ''}`], undefined, s.isValid));
    } else {
      add(['-', '(no popup)', '-', '-', '-', u.expected ? '(server result not seen)' : '(no ULIP check run)', '-']);
    }
  }

  // ------------------------------------------------------------- ULIP Checklist (every check the server ran, Green = valid, Red = not valid)
  const uc = wb.addWorksheet('ULIP Checklist', { views: [{ state: 'frozen', ySplit: 1 }] });
  const kcols: [string, number][] = [
    ['Test ID', 10], ['Combination', 34], ['Indent ID', 11], ['LR Number', 14], ['Trip Number', 14], ['#', 5],
    ['ULIP check', 40], ['Result', 12], ['ULIP text (server detail / popup line)', 60], ['"ULIP Validation Failed" popup', 22], ['Popup line colour', 14],
  ];
  uc.columns = kcols.map(([header, width]) => ({ header, width }));
  styleHeader(uc.getRow(1));
  for (const r of sorted.filter((x) => x.indentId)) {
    const u = r.ulip;
    const failedPopup = u.popupShown && /fail/i.test(u.headline);
    const base = [r.combo.id, describeCombo(r.combo), r.indentId, r.lrNumber || '-', r.tripNumber || '-'];
    if (!u.serverChecks.length) {
      const row = uc.addRow([...base, '-', u.expected ? '(server result not seen)' : '(no ULIP check - Driver/Vehicle not given)', '-', '-', failedPopup ? 'TRIGGERED' : 'Not triggered', '-']);
      row.eachCell({ includeEmpty: true }, (c) => (c.border = border));
      row.getCell(7).font = { italic: true, color: { argb: 'FF666666' } };
      continue;
    }
    u.serverChecks.forEach((chk, i) => {
      const line = u.lines.find((l) => l.text.toLowerCase().includes(chk.title.toLowerCase()));
      const text = [chk.subTitle, line && line.text.trim().toLowerCase() !== chk.title.trim().toLowerCase() ? line.text : ''].filter(Boolean).join(' | ');
      const row = uc.addRow([...base, i + 1, chk.title, chk.isValid ? 'Valid' : 'NOT valid', text || (chk.isValid ? 'Valid' : 'Failed'), failedPopup ? 'TRIGGERED' : 'Not triggered', line ? line.colour : '-']);
      row.alignment = { vertical: 'top', wrapText: true };
      row.eachCell({ includeEmpty: true }, (c) => (c.border = border));
      const argb = chk.isValid ? TEXT_GREEN : TEXT_RED;
      row.getCell(7).font = { bold: true, color: { argb } };
      row.getCell(8).font = { bold: true, color: { argb: 'FFFFFFFF' } };
      row.getCell(8).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb } };
      row.getCell(9).font = { bold: !chk.isValid, color: { argb } };
      row.getCell(10).font = { bold: true, color: { argb: failedPopup ? TEXT_RED : TEXT_GREEN } };
      if (line && (line.colour === 'Green' || line.colour === 'Red')) row.getCell(11).font = { bold: true, color: { argb: line.colour === 'Green' ? TEXT_GREEN : TEXT_RED } };
    });
  }

  // ------------------------------------------------------------- Execution Log (the console output, coloured by level)
  if (ctx.log?.length) {
    const lg = wb.addWorksheet('Execution Log', { views: [{ state: 'frozen', ySplit: 1 }] });
    lg.columns = [
      { header: 'Time (IST)', width: 20 }, { header: 'Test ID', width: 10 }, { header: 'Level', width: 8 }, { header: 'Role', width: 18 },
      { header: 'Message', width: 100 }, { header: 'Expected', width: 30 }, { header: 'Actual', width: 30 },
    ];
    styleHeader(lg.getRow(1));
    const windows = sorted.map((r) => ({ id: r.combo.id, from: Date.parse(r.startedAt), to: Date.parse(r.startedAt) + (r.durationSec + 2) * 1000 }));
    const levelColour: Record<string, string> = { PASS: TEXT_GREEN, FAIL: TEXT_RED, WARN: 'FFB26A00', INFO: 'FF333333' };
    for (const e of ctx.log) {
      const t = Date.parse(e.timestamp);
      const id = (e.message.match(/\b(CMB|OPW)-\d{2}\b/) ?? [])[0] ?? windows.find((w) => t >= w.from && t <= w.to)?.id ?? '-';
      const row = lg.addRow([new Date(t).toLocaleString('en-GB', { timeZone: 'Asia/Kolkata' }), id, e.level, e.role, e.message, e.expected ?? '', e.actual ?? '']);
      row.alignment = { vertical: 'top', wrapText: true };
      const argb = levelColour[e.level] ?? 'FF333333';
      row.getCell(3).font = { bold: true, color: { argb: 'FFFFFFFF' } };
      row.getCell(3).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb } };
      row.getCell(5).font = { color: { argb }, bold: e.level !== 'INFO' };
    }
    lg.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: 7 } };
  }

  // ------------------------------------------------------------- Test Data
  const td = wb.addWorksheet('Test Data');
  td.columns = [{ width: 34 }, { width: 60 }];
  td.addRow(['Test data used for every combination', '']);
  styleHeader(td.getRow(1));
  for (const [k, v] of ctx.testData) {
    const r = td.addRow([k, v]);
    r.getCell(1).font = { bold: true };
    r.alignment = { wrapText: true, vertical: 'top' };
  }
  td.addRow([]);
  const legend = td.addRow(['How the combinations are built', '']);
  styleHeader(legend);
  const vehicleLine = noVehicle ? 'Vehicle: no Vehicle dropdown for this service; the optional "Vehicle No" text box is left empty' : 'Vehicle: Given = the vehicle above is selected';
  const countLine = noVehicle ? '2 x 2 x 3 = 12 combinations (OPW-01 ... OPW-12)' : '2 x 2 x 3 x 2 = 24 combinations (CMB-01 ... CMB-24)';
  for (const t of ['BA: Given = the BA above is selected, Not given = left empty', 'Driver: Given = the driver above is selected', 'GPS: Not given = GPS Device Type left on the default and no device; GPS Device = the device above; SIM Tracking = the "SIM Tracking" card', vehicleLine, countLine]) {
    td.addRow([t, '']).alignment = { wrapText: true };
    td.mergeCells(`A${td.lastRow!.number}:B${td.lastRow!.number}`);
  }

  fs.mkdirSync(folder, { recursive: true });
  const stamp = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Kolkata' }).replace(/[: ]/g, (m) => (m === ' ' ? '_' : '-'));
  const file = path.join(folder, `${ctx.company}_${ctx.role.replace(/\s+/g, '')}_Assignment_Combinations_${stamp}.xlsx`);
  await wb.xlsx.writeFile(file);
  return file;
}
