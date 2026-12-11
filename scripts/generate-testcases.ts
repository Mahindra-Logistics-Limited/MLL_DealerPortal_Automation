/**
 * Creates a NEW test case workbook from a requirement file, in the Company_TestCase_Template format.
 *
 *   npm run generate:testcases -- requirements/Indent_Vehicle_Assignment_Flow.json
 *
 * - The workbook is named after the task (taskName) and saved in testcases/.
 * - It NEVER overwrites an existing workbook, so earlier test cases stay untouched.
 * - New cases start with Status = DRAFT. A person reviews them, sets APPROVED, then runs `npm run approve`.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import ExcelJS from 'exceljs';
import { FIRST_DATA_ROW, HEADERS, SHEET_NAME, readAllTestCases } from '../src/core/excel';

interface RequirementCase {
  id: string;
  category: string;
  priority: string;
  title: string;
  preconditions: string;
  steps: string[];
  expected: string;
}
interface Requirement {
  taskId: string;
  taskName: string;
  testCases: RequirementCase[];
}

const root = path.resolve(__dirname, '..');

/** Removes every row from `first` down, one at a time (ExcelJS bulk splice leaves styled rows behind). */
function clearRows(sheet: ExcelJS.Worksheet, first: number): void {
  for (let r = sheet.rowCount; r >= first; r--) sheet.spliceRows(r, 1);
}

(async () => {
  const file = process.argv[2];
  if (!file) {
    console.error('Usage: npm run generate:testcases -- requirements/<file>.json');
    process.exit(2);
  }
  const req = JSON.parse(fs.readFileSync(path.resolve(file), 'utf8')) as Requirement;
  if (!req.taskName || !req.testCases?.length) throw new Error('Requirement needs taskName and testCases');

  const outFile = path.join(root, 'testcases', `${req.taskName.trim().replace(/[^A-Za-z0-9]+/g, '_')}.xlsx`);
  if (fs.existsSync(outFile)) {
    console.error(`Refusing to overwrite existing ${path.relative(root, outFile)}. Use a new task name for new test cases.`);
    process.exit(1);
  }
  const existing = await readAllTestCases(path.join(root, 'testcases'));
  const clash = req.testCases.filter((t) => existing.has(t.id)).map((t) => t.id);
  if (clash.length) {
    console.error(`Test ID(s) already used in another workbook: ${clash.join(', ')}`);
    process.exit(1);
  }

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(path.join(root, 'templates', 'Company_TestCase_Template.xlsx'));
  const ws = wb.getWorksheet(SHEET_NAME)!;
  const summary = wb.getWorksheet('Summary')!;

  // Snapshot template styles before clearing the sample rows.
  const rowStyle = new Map<string, Partial<ExcelJS.Style>[]>();
  const priorityStyle = new Map<string, Partial<ExcelJS.Style>>();
  for (let r = FIRST_DATA_ROW; r <= ws.rowCount; r++) {
    const cat = String(ws.getCell(r, 2).value ?? '');
    if (!rowStyle.has(cat)) rowStyle.set(cat, HEADERS.map((_, c) => ({ ...ws.getCell(r, c + 1).style })));
    const pri = String(ws.getCell(r, 3).value ?? '');
    if (!priorityStyle.has(pri)) priorityStyle.set(pri, { ...ws.getCell(r, 3).style });
  }
  const fallback = [...rowStyle.values()][0];
  const rowHeight = ws.getRow(FIRST_DATA_ROW).height;
  const s = {
    header: { ...summary.getCell('A3').style },
    body: { ...summary.getCell('A4').style },
    total: { ...summary.getCell('A13').style },
    legend: { ...summary.getCell('A15').style },
    legendText: { ...summary.getCell('B16').style },
  };

  clearRows(ws, FIRST_DATA_ROW);
  const title = `${req.taskId} – ${req.taskName} – Test Cases`;
  ws.getCell('A1').value = title;

  req.testCases.forEach((t, i) => {
    const r = FIRST_DATA_ROW + i;
    const values = [t.id, t.category, t.priority, t.title, t.preconditions, t.steps.map((x, n) => `${n + 1}. ${x}`).join('\n'), t.expected, 'DRAFT', ''];
    const styles = rowStyle.get(t.category) ?? fallback;
    values.forEach((v, c) => {
      const cell = ws.getCell(r, c + 1);
      cell.value = v;
      cell.style = c === 2 && priorityStyle.has(t.priority) ? priorityStyle.get(t.priority)! : styles[c];
    });
    if (rowHeight) ws.getRow(r).height = rowHeight;
  });

  // Rebuild the Summary sheet with live formulas.
  summary.getCell('A1').value = `${req.taskId} – ${req.taskName} – Test Case Summary`;
  clearRows(summary, 3);
  const cats = [...new Set(req.testCases.map((t) => t.category))].sort();
  const header = ['Category / Priority', 'Total', 'P0', 'P1', 'P2'];
  header.forEach((h, c) => {
    const cell = summary.getCell(3, c + 1);
    cell.value = h;
    cell.style = s.header;
  });
  const range = (col: string) => `'${SHEET_NAME}'!$${col}$${FIRST_DATA_ROW}:$${col}$500`;
  const count = (cat: string | null, p: string | null) =>
    req.testCases.filter((t) => (!cat || t.category === cat) && (!p || t.priority === p)).length;
  const put = (row: number, label: string, cat: string | null, style: Partial<ExcelJS.Style>) => {
    const crit = cat ? `${range('B')},$A${row}` : '';
    const cell = (col: number, formula: string, result: number) => {
      const c = summary.getCell(row, col);
      c.value = { formula, result };
      c.style = style;
    };
    const a = summary.getCell(row, 1);
    a.value = label;
    a.style = style;
    cell(2, cat ? `COUNTIF(${crit})` : `COUNTA(${range('A')})`, count(cat, null));
    ['P0', 'P1', 'P2'].forEach((p, i) =>
      cell(3 + i, cat ? `COUNTIFS(${crit},${range('C')},"${p}")` : `COUNTIF(${range('C')},"${p}")`, count(cat, p)),
    );
  };
  cats.forEach((c, i) => put(4 + i, c, c, s.body));
  put(4 + cats.length, 'TOTAL', null, s.total);
  const legend = 6 + cats.length;
  summary.getCell(legend, 1).value = 'Priority Legend:';
  summary.getCell(legend, 1).style = s.legend;
  [['P0', 'Critical – Must test before release'], ['P1', 'High – Should test'], ['P2', 'Medium']].forEach(([p, text], i) => {
    summary.getCell(legend + 1 + i, 1).value = p;
    summary.getCell(legend + 1 + i, 1).style = s.legend;
    summary.getCell(legend + 1 + i, 2).value = text;
    summary.getCell(legend + 1 + i, 2).style = s.legendText;
  });

  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  await wb.xlsx.writeFile(outFile);
  console.log(`Created ${path.relative(root, outFile)} with ${req.testCases.length} test case(s), all Status=DRAFT.`);
})().catch((e) => {
  console.error(e.message);
  process.exit(2);
});
