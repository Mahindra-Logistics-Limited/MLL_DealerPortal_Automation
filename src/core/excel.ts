import * as fs from 'node:fs';
import * as path from 'node:path';
import ExcelJS from 'exceljs';
import type { ApprovalStatus, TestCaseRecord } from './types';

export const SHEET_NAME = 'Test Cases';
export const HEADERS = [
  'Test ID',
  'Category',
  'Priority',
  'Test Title',
  'Preconditions',
  'Test Steps',
  'Expected Result',
  'Status',
  'Remarks',
] as const;
export const HEADER_ROW = 2;
export const FIRST_DATA_ROW = 3;

export function cellText(v: ExcelJS.CellValue | undefined): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') {
    if ('richText' in v) return v.richText.map((r) => r.text).join('');
    if ('result' in v) return String(v.result ?? '');
    if ('text' in v) return String(v.text);
  }
  return String(v);
}

export function normalizeStatus(raw: string): ApprovalStatus {
  const s = raw.trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (s === '') return 'DRAFT'; // a blank Status in the template means "not yet reviewed"
  const known: ApprovalStatus[] = ['DRAFT', 'IN_REVIEW', 'APPROVED', 'REJECTED', 'NEEDS_CLARIFICATION'];
  return (known as string[]).includes(s) ? (s as ApprovalStatus) : 'UNKNOWN';
}

export async function readWorkbook(filePath: string): Promise<TestCaseRecord[]> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(filePath);
  const ws = wb.getWorksheet(SHEET_NAME);
  const file = path.basename(filePath);
  if (!ws) throw new Error(`${file}: sheet "${SHEET_NAME}" not found (use templates/Company_TestCase_Template.xlsx)`);

  HEADERS.forEach((h, i) => {
    const actual = cellText(ws.getCell(HEADER_ROW, i + 1).value).trim();
    if (actual !== h) throw new Error(`${file}: column ${i + 1} must be "${h}" but is "${actual}"`);
  });

  const records: TestCaseRecord[] = [];
  for (let r = FIRST_DATA_ROW; r <= ws.rowCount; r++) {
    const get = (c: number) => cellText(ws.getCell(r, c).value).replace(/\r\n/g, '\n').trim();
    const id = get(1);
    if (!id) continue;
    const rawStatus = get(8);
    records.push({
      id,
      category: get(2),
      priority: get(3),
      title: get(4),
      preconditions: get(5),
      steps: get(6),
      expected: get(7),
      status: normalizeStatus(rawStatus),
      rawStatus,
      remarks: get(9),
      sourceFile: file,
      rowNumber: r,
    });
  }
  return records;
}

/** Reads every task workbook in the folder. Test IDs must be unique across all workbooks. */
export async function readAllTestCases(dir: string): Promise<Map<string, TestCaseRecord>> {
  const map = new Map<string, TestCaseRecord>();
  if (!fs.existsSync(dir)) return map;
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.toLowerCase().endsWith('.xlsx') && !f.startsWith('~$'))
    .sort();
  for (const f of files) {
    for (const rec of await readWorkbook(path.join(dir, f))) {
      const existing = map.get(rec.id);
      if (existing) {
        throw new Error(
          `Duplicate Test ID ${rec.id} in ${rec.sourceFile} (row ${rec.rowNumber}) and ${existing.sourceFile} (row ${existing.rowNumber})`,
        );
      }
      map.set(rec.id, rec);
    }
  }
  return map;
}
