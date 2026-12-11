import * as fs from 'node:fs';
import * as path from 'node:path';
import { renderSummary, renderTestReport, reportFileName, stamp, type ReportRow } from './summary';

export interface RunMeta {
  startedAt: Date;
  durationMs: number;
  browser?: string;
}

/**
 * One execution writes NEW files and never overwrites an earlier execution:
 *   reports/dealer/runs/<yyyy-MM-dd HH-mm-ss>/                                                  (one folder per execution)
 *       <Company> - Create Indent_<Role> Login - <yyyy-MM-dd HH-mm-ss>.html                     (one per test case)
 *       Dealer Portal - Execution Summary - <yyyy-MM-dd HH-mm-ss>.html                          (all test cases, with links)
 * and refreshes reports/dealer/summary.html (+ summary.json) as "the latest run".
 */
export function writeReports(rows: ReportRow[], meta: RunMeta, baseDir: string): { summaryFile: string; testFiles: string[] } {
  const folder = stamp(meta.startedAt);
  const runs = path.join(baseDir, 'runs', folder);
  fs.mkdirSync(runs, { recursive: true });

  const testFiles = rows.map((row) => {
    const file = path.join(runs, reportFileName(row, meta.startedAt));
    fs.writeFileSync(file, renderTestReport(row, meta));
    return file;
  });

  const summaryName = `Dealer Portal - Execution Summary - ${stamp(meta.startedAt)}.html`;
  const html = renderSummary(rows, meta, (row) => reportFileName(row, meta.startedAt));
  const summaryFile = path.join(runs, summaryName);
  fs.writeFileSync(summaryFile, html);
  // The latest-run copy sits one folder up, so its links point into runs/.
  fs.writeFileSync(path.join(baseDir, 'summary.html'), renderSummary(rows, meta, (row) => `runs/${folder}/${reportFileName(row, meta.startedAt)}`));
  fs.writeFileSync(path.join(baseDir, 'summary.json'), JSON.stringify(rows.map(({ screenshot, ...rest }) => ({ ...rest, screenshot: screenshot ? '(embedded in the HTML report)' : undefined })), null, 2));
  return { summaryFile, testFiles };
}
