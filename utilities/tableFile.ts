import * as fs from 'node:fs';
import ExcelJS from 'exceljs';

/** A downloaded / uploaded sheet: header captions and the data rows (cell texts), first worksheet only. */
export interface SheetData {
  headers: string[];
  rows: string[][];
}

const text = (v: ExcelJS.CellValue): string => {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'object') {
    if ('richText' in v) return v.richText.map((t) => t.text).join('');
    if ('text' in v) return String(v.text);
    if ('result' in v) return String(v.result ?? '');
  }
  return String(v);
};

/** Reads .xlsx or .csv (comma / semicolon) into headers + rows. Header row = first non-empty row. */
export async function readSheet(file: string): Promise<SheetData> {
  if (/\.csv$/i.test(file)) {
    const lines = fs.readFileSync(file, 'utf8').replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
    const sep = (lines[0]?.match(/;/g)?.length ?? 0) > (lines[0]?.match(/,/g)?.length ?? 0) ? ';' : ',';
    const split = (l: string) => (l.match(new RegExp(`("([^"]|"")*"|[^${sep}]*)(${sep}|$)`, 'g')) ?? []).slice(0, -1).map((c) => c.replace(new RegExp(`${sep}$`), '').replace(/^"|"$/g, '').replace(/""/g, '"').trim());
    const [head, ...rest] = lines.map(split);
    return { headers: head ?? [], rows: rest };
  }
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  const ws = wb.worksheets[0];
  const all: string[][] = [];
  ws?.eachRow({ includeEmpty: false }, (row) => {
    const cells: string[] = [];
    row.eachCell({ includeEmpty: true }, (c, col) => (cells[col - 1] = text(c.value).trim()));
    all.push(Array.from(cells, (c) => c ?? ''));
  });
  const [head, ...rest] = all;
  return { headers: head ?? [], rows: rest };
}

/** Writes rows under the template's existing header row (row 1 of the first sheet), keeping the template's formatting. */
export async function fillTemplate(template: string, out: string, rows: Record<string, string>[], match: (header: string, key: string) => boolean): Promise<string[]> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(template);
  const ws = wb.worksheets[0];
  const headers: string[] = [];
  ws.getRow(1).eachCell({ includeEmpty: true }, (c, col) => (headers[col - 1] = text(c.value).trim()));
  const unmatched = new Set<string>();
  rows.forEach((r, i) => {
    const row = ws.getRow(2 + i);
    for (const [key, value] of Object.entries(r)) {
      const col = headers.findIndex((h) => h && match(h, key));
      if (col < 0) unmatched.add(key);
      else row.getCell(col + 1).value = value;
    }
    row.commit();
  });
  await wb.xlsx.writeFile(out);
  return [...unmatched];
}
