import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { FullConfig, FullResult, Reporter, TestCase, TestResult, TestStep } from '@playwright/test/reporter';
import { toRow, type RunInfo, type StepInfo } from './summary';
import { writeReports } from './write';

/**
 * Writes the clean summary report: reports/dealer/summary.html (+ summary.json).
 * Shows, per test case, who logged in, Indent ID, LR / Trip number and the business values that were selected,
 * with charts. The detailed Playwright HTML report stays available as `npm run report:detail`.
 */
/**
 * Opens this execution's "Dealer Portal - Execution Summary - <timestamp>.html" in Chrome (default browser if Chrome is not
 * installed). Skipped on CI or when OPEN_REPORT=false. Never fails the run.
 */
function openInChrome(file: string): void {
  if (process.env.CI || /^(false|0|no)$/i.test(process.env.OPEN_REPORT ?? '')) return;
  try {
    const url = pathToFileURL(file).href;
    const candidates = [
      process.env.CHROME_PATH,
      path.win32.join('C:\\', 'Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.win32.join('C:\\', 'Program Files (x86)', 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(process.env.LOCALAPPDATA ?? '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    ].filter((c): c is string => !!c && fs.existsSync(c));
    if (candidates.length) spawn(candidates[0], [url], { detached: true, stdio: 'ignore' }).unref();
    else spawn('cmd.exe', ['/c', 'start', '""', url], { detached: true, stdio: 'ignore' }).unref();
  } catch {
    /* the report is on disk either way */
  }
}

/** Playwright actions worth listing under a step (clicks, typing, navigation ...), not the reads and waits. */
const ACTION = /^(click|dblclick|double click|fill|type|press|select|check|uncheck|navigate|goto|hover|set input|clear|tap|upload|reload|go back)/i;

/**
 * Credentials never reach a report: every value of a .env login variable (…USERNAME, …PASSWORD, …OTP, …_B64) is
 * replaced by ***, and in a login step the text typed (Fill / Type / Press sequence) is hidden whatever it is.
 */
const SECRET_VARS = /(USER(NAME)?|PASS(WORD)?|OTP|_B64|SECRET|TOKEN)$/i;
function secrets(): string[] {
  return Object.entries(process.env)
    .filter(([k, v]) => SECRET_VARS.test(k) && v && v.length >= 3 && !/^(your-|changeme|placeholder)/i.test(v))
    .map(([, v]) => v!)
    .sort((a, b) => b.length - a.length);
}
export function maskAction(title: string, inLogin: boolean): string {
  let out = title;
  for (const s of secrets()) out = out.split(s).join('***');
  if (inLogin) out = out.replace(/^((?:fill|type|press sequentially)\s+)(["'`]).*\2/i, '$1"***"');
  return out;
}

/** A test.step with its own test.steps nested and the Playwright actions done directly in it. */
function toStep(s: TestStep): StepInfo {
  const children = s.steps.filter((c) => c.category === 'test.step').map(toStep);
  const inLogin = /log\s*-?in|sign\s*in/i.test(s.title);
  const actions = s.steps
    .filter((c) => c.category === 'pw:api' && ACTION.test(c.title))
    .slice(0, 60)
    .map((c) => ({ title: maskAction(c.title, inLogin), failed: !!c.error }));
  return { title: s.title, durationMs: s.duration, failed: !!s.error, ...(children.length ? { children } : {}), ...(actions.length ? { actions } : {}) };
}

class DealerSummaryReporter implements Reporter {
  private readonly runs = new Map<string, RunInfo>();
  private startedAt = new Date();
  private browser?: string;

  constructor(private readonly options: { outputFolder?: string } = {}) {}

  onBegin(config: FullConfig): void {
    this.startedAt = new Date();
    this.browser = config.projects[0]?.name;
  }

  onTestEnd(test: TestCase, result: TestResult): void {
    // A retry replaces the earlier attempt: the report shows the final outcome of each test case.
    this.runs.set(test.id, {
      title: test.title,
      file: test.location.file,
      status: result.status,
      durationMs: result.duration,
      errorMessage: result.error?.message,
      annotations: test.annotations,
      attachments: result.attachments.map((a) => ({ name: a.name, path: a.path })),
      steps: result.steps.filter((s) => s.category === 'test.step').map(toStep),
    });
  }

  onEnd(result: FullResult): void {
    const rows = [...this.runs.values()].filter((r) => !/[\\/]smoke[\\/]|[\\/]standin[\\/]/i.test(r.file)).map(toRow);
    if (!rows.length) return;
    const dir = path.resolve(this.options.outputFolder ?? 'reports/dealer');
    const { summaryFile, testFiles } = writeReports(rows, { startedAt: this.startedAt, durationMs: result.duration, browser: this.browser }, dir);
    console.log(`
Reports written (${testFiles.length} test case report(s) + summary):`);
    testFiles.forEach((f) => console.log(`  ${f}`));
    console.log(`  ${summaryFile}
  Open the latest summary with: npm run report`);
    openInChrome(summaryFile);
  }

  printsToStdio(): boolean {
    return false;
  }
}

export default DealerSummaryReporter;
