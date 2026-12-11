import * as fs from 'node:fs';
import * as path from 'node:path';
import type { ResultRow } from './types';

export interface RunSummary {
  runId: string;
  environment: string;
  baseUrl: string;
  browser: string;
  headless: boolean;
  stopOnFailure: boolean;
  startedAt: string;
  finishedAt: string;
  totals: Record<string, number>;
  exitCode: number;
  results: ResultRow[];
}

export function countByStatus(results: ResultRow[]): Record<string, number> {
  const totals: Record<string, number> = { TOTAL: results.length };
  for (const r of results) totals[r.executionStatus] = (totals[r.executionStatus] ?? 0) + 1;
  return totals;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const COLORS: Record<string, string> = {
  PASSED: '#1e8e3e',
  FAILED: '#d93025',
  BLOCKED: '#e8710a',
  SKIPPED: '#5f6368',
  NOT_AUTOMATED: '#9334e6',
  NOT_APPROVED: '#5f6368',
  REAPPROVAL_REQUIRED: '#b06000',
  NOT_FOUND: '#d93025',
};

/** Links are written relative to the report so the run folder can be zipped and moved. */
export function renderHtml(summary: RunSummary, runDir: string): string {
  const rel = (p: string) => path.relative(runDir, p).split(path.sep).join('/');
  const links = (label: string, files: string[]) =>
    files.map((f, i) => `<a href="${esc(rel(f))}">${label}${files.length > 1 ? ' ' + (i + 1) : ''}</a>`).join(' ');

  const rows = summary.results
    .map((r) => {
      const evidence = [
        links('screenshot', r.screenshots),
        links('trace', r.traces),
        links('video', r.videos),
        links('log', r.logs),
        r.playwrightReport ? `<a href="${esc(rel(r.playwrightReport))}">playwright report</a>` : '',
      ]
        .filter(Boolean)
        .join('<br>');
      const skipped = r.skippedBecauseOfFailure ? `Yes: ${esc(r.skippedReason)}` : 'No';
      return `<tr>
<td>${r.flowSequence}.${r.order}</td><td>${esc(r.flowName)}</td><td><b>${esc(r.testCaseId)}</b></td><td>${esc(r.description)}</td>
<td>${esc(r.approvalStatus)}</td>
<td><span class="pill" style="background:${COLORS[r.executionStatus] ?? '#444'}">${r.executionStatus}</span></td>
<td>${r.loginStatus}</td><td>${esc(r.startTime)}</td><td>${esc(r.endTime)}</td><td>${(r.durationMs / 1000).toFixed(1)}s</td>
<td class="fail">${esc(r.failureDetails)}</td><td>${evidence}</td><td>${skipped}</td></tr>`;
    })
    .join('\n');

  const totals = Object.entries(summary.totals)
    .map(([k, v]) => `<span class="pill" style="background:${COLORS[k] ?? '#1f3864'}">${k}: ${v}</span>`)
    .join(' ');

  return `<!doctype html><html><head><meta charset="utf-8"><title>Execution Report ${esc(summary.runId)}</title>
<style>
body{font-family:Segoe UI,Arial,sans-serif;margin:20px;color:#202124}
table{border-collapse:collapse;width:100%;font-size:12px}th{background:#2f5496;color:#fff;text-align:left}
td,th{border:1px solid #c8d3e6;padding:5px;vertical-align:top}tr:nth-child(even){background:#f3f7fc}
.pill{color:#fff;border-radius:10px;padding:2px 9px;font-weight:600;white-space:nowrap}.fail{color:#b3261e;white-space:pre-wrap;max-width:360px}
</style></head><body>
<h2>Consolidated Execution Report</h2>
<p>Run <b>${esc(summary.runId)}</b> | Environment <b>${esc(summary.environment)}</b> (${esc(summary.baseUrl)}) |
Browser <b>${esc(summary.browser)}</b> ${summary.headless ? 'headless' : 'headed'} | stopOnFailure <b>${summary.stopOnFailure}</b></p>
<p>${esc(summary.startedAt)} to ${esc(summary.finishedAt)} | exit code <b>${summary.exitCode}</b></p>
<p>${totals}</p>
<table><thead><tr><th>Seq</th><th>Flow</th><th>Test Case ID</th><th>Description</th><th>Approval</th><th>Execution</th><th>Login</th>
<th>Start</th><th>End</th><th>Duration</th><th>Failure details</th><th>Evidence</th><th>Skipped due to failure</th></tr></thead>
<tbody>${rows}</tbody></table></body></html>`;
}

/** Writes execution-summary.json and report.html into the run folder, and points runs/latest.json at it. */
export function writeReports(summary: RunSummary, runsRoot: string, runDir: string): { json: string; html: string } {
  const json = path.join(runDir, 'execution-summary.json');
  const html = path.join(runDir, 'report.html');
  fs.writeFileSync(json, JSON.stringify(summary, null, 2));
  fs.writeFileSync(html, renderHtml(summary, runDir));
  fs.writeFileSync(path.join(runsRoot, 'latest.json'), JSON.stringify({ runId: summary.runId, html, json }, null, 2));
  return { json, html };
}
