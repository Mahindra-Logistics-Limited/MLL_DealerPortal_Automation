import * as fs from 'node:fs';
import * as path from 'node:path';
import ExcelJS from 'exceljs';

/** One data row of a sheet: header text -> cell text, plus the Excel row number and whether the row is highlighted. */
export interface SheetRow {
  excelRow: number;
  values: Record<string, string>;
  /** A fill colour on any cell of the row (the errors file highlights the rows to fix). */
  highlighted: boolean;
}

export interface SheetRead {
  file: string;
  sheet: string;
  sheets: string[];
  headers: string[];
  rows: SheetRow[];
}

const two = (n: number) => String(n).padStart(2, '0');

/** Text of a cell as a person sees it; a date cell -> DD-MM-YYYY (time added when it has one). */
export function cellText(cell: ExcelJS.Cell): string {
  const v = cell.value as unknown;
  if (v instanceof Date) {
    const base = `${two(v.getUTCDate())}-${two(v.getUTCMonth() + 1)}-${v.getUTCFullYear()}`;
    return v.getUTCHours() || v.getUTCMinutes() ? `${base} ${two(v.getUTCHours())}:${two(v.getUTCMinutes())}` : base;
  }
  if (v && typeof v === 'object') {
    const o = v as { richText?: { text: string }[]; text?: string; result?: unknown; hyperlink?: string };
    if (o.richText) return o.richText.map((x) => x.text).join('').trim();
    if (o.text !== undefined) return String(o.text).trim();
    if (o.result !== undefined) return String(o.result).trim();
  }
  return (cell.text ?? '').toString().trim();
}

/** Any date text ("01-12-2026", "01/12/2026", "2026-12-01", "1-Dec-2026", with or without a time) -> YYYY-MM-DD, or ''. */
export function isoDate(text: string): string {
  const t = text.trim();
  let m = /(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(t);
  if (m) return `${m[1]}-${two(+m[2])}-${two(+m[3])}`;
  m = /(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/.exec(t);
  if (m) return `${m[3]}-${two(+m[2])}-${two(+m[1])}`;
  m = /(\d{1,2})[-\s]([A-Za-z]{3})[A-Za-z]*[-\s,]+(\d{4})/.exec(t);
  if (m) {
    const mon = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(m[2].toLowerCase()) + 1;
    if (mon) return `${m[3]}-${two(mon)}-${two(+m[1])}`;
  }
  return '';
}

/**
 * Reads a workbook: the named sheet (else the first), header = the first row with 2+ filled cells, then every
 * non-empty row as header -> text.
 */
export async function readSheet(file: string, sheetName?: string): Promise<SheetRead> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  const ws = (sheetName && wb.getWorksheet(sheetName)) || wb.worksheets[0];
  if (!ws) return { file, sheet: '', sheets: [], headers: [], rows: [] };
  let headerRow = 0;
  let headers: string[] = [];
  ws.eachRow({ includeEmpty: false }, (row, i) => {
    if (headerRow) return;
    const texts: string[] = [];
    for (let c = 1; c <= ws.columnCount; c++) texts.push(cellText(row.getCell(c)));
    if (texts.filter(Boolean).length >= 2) {
      headerRow = i;
      headers = texts;
    }
  });
  while (headers.length && !headers[headers.length - 1]) headers.pop();
  const rows: SheetRow[] = [];
  ws.eachRow({ includeEmpty: false }, (row, i) => {
    if (i <= headerRow) return;
    const values: Record<string, string> = {};
    let any = false;
    let highlighted = false;
    headers.forEach((h, c) => {
      const cell = row.getCell(c + 1);
      const t = cellText(cell);
      if (t) any = true;
      const fill = cell.fill as { type?: string; pattern?: string; fgColor?: { argb?: string } } | undefined;
      if (fill?.type === 'pattern' && fill.pattern && fill.pattern !== 'none' && fill.fgColor?.argb && !/^(FF)?FFFFFF$/i.test(fill.fgColor.argb)) highlighted = true;
      values[h || `Column ${c + 1}`] = t;
    });
    if (any) rows.push({ excelRow: i, values, highlighted });
  });
  return { file, sheet: ws.name, sheets: wb.worksheets.map((w) => w.name), headers, rows };
}

/**
 * Writes an upload file FROM the template (its dropdowns, Master Data and Instructions sheets are kept): the data rows
 * of `sheet` are cleared and `rows` written from row 2 as text. `header` replaces header cells (for the wrong-header case).
 */
export async function writeFromTemplate(
  template: string,
  out: string,
  sheet: string,
  rows: Record<string, string>[],
  header?: Record<string, string>,
): Promise<string> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(template);
  const ws = wb.getWorksheet(sheet);
  if (!ws) throw new Error(`The template ${template} has no "${sheet}" sheet`);
  const headers: string[] = [];
  for (let c = 1; c <= ws.columnCount; c++) headers.push(cellText(ws.getRow(1).getCell(c)));
  for (let r = 2; r <= Math.max(ws.rowCount, rows.length + 1); r++) for (let c = 1; c <= headers.length; c++) ws.getRow(r).getCell(c).value = null;
  rows.forEach((data, i) => {
    const row = ws.getRow(i + 2);
    headers.forEach((h, c) => {
      const v = data[h];
      if (v !== undefined && v !== '') {
        row.getCell(c + 1).value = v;
        row.getCell(c + 1).numFmt = '@';
      }
    });
    row.commit();
  });
  if (header) headers.forEach((h, c) => header[h] !== undefined && (ws.getRow(1).getCell(c + 1).value = header[h]));
  fs.mkdirSync(path.dirname(out), { recursive: true });
  await wb.xlsx.writeFile(out);
  return out;
}

/** Same rows as a CSV file (the wrong-file-type case). */
export function writeCsv(out: string, headers: string[], rows: Record<string, string>[]): string {
  const q = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, [headers.map(q).join(','), ...rows.map((r) => headers.map((h) => q(r[h] ?? '')).join(','))].join('\r\n'));
  return out;
}

/** Header texts of a sheet of the template (row 1). */
export async function templateHeaders(template: string, sheet: string): Promise<string[]> {
  return (await readSheet(template, sheet)).headers;
}

/** One column of the template's Master Data sheet (e.g. "Lane", "Reporting Slot"). */
export async function masterColumn(template: string, masterSheet: string, header: string): Promise<string[]> {
  const read = await readSheet(template, masterSheet);
  return [...new Set(read.rows.map((r) => r.values[header]).filter(Boolean))];
}
