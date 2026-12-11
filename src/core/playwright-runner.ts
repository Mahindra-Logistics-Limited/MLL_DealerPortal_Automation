import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { ExecutionConfig } from './config';
import { redact, type Logger } from './logger';
import { ROOT } from './prepare';
import type { CaseOutcome, Evidence, LoginStatus, PlanItem } from './types';

const ANSI = /\u001b\[[0-9;]*m/g;

function walk(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : [p];
  });
}

/** Pulls the first error messages out of Playwright's JSON report. */
function jsonFailures(report: any): { errors: string[]; unexpected: number; expected: number } {
  const errors: string[] = [];
  const visit = (suite: any) => {
    for (const spec of suite.specs ?? []) {
      for (const t of spec.tests ?? []) {
        for (const r of t.results ?? []) {
          for (const err of r.errors ?? []) errors.push(String(err.message ?? '').replace(ANSI, '').trim());
        }
      }
    }
    for (const s of suite.suites ?? []) visit(s);
  };
  for (const s of report.suites ?? []) visit(s);
  return { errors, unexpected: report.stats?.unexpected ?? 0, expected: report.stats?.expected ?? 0 };
}

function readJson(file: string): any | undefined {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
}

/**
 * Runs ONE test case in its own Playwright process with its own output folders,
 * so results of earlier cases are never overwritten.
 */
export function makeCaseRunner(config: ExecutionConfig, runDir: string, logger: Logger) {
  const cli = path.join(ROOT, 'node_modules', '@playwright', 'test', 'cli.js');

  return async (item: PlanItem): Promise<CaseOutcome> => {
    const id = item.testCaseId;
    const dir = path.join(runDir, `${String(item.order).padStart(2, '0')}_${id}`);
    const artifacts = path.join(dir, 'artifacts');
    const htmlDir = path.join(dir, 'html');
    const jsonFile = path.join(dir, 'pw-report.json');
    const resultFile = path.join(dir, 'tc-result.json');
    const logFile = path.join(dir, 'playwright.log');
    fs.mkdirSync(dir, { recursive: true });

    const env = {
      ...process.env,
      PW_BROWSER: config.browser,
      PW_HEADLESS: String(config.headless),
      PW_OUTPUT_DIR: artifacts,
      PW_HTML_DIR: htmlDir,
      PW_JSON_FILE: jsonFile,
      PW_TEST_TIMEOUT: String(config.testTimeoutMs),
      TC_RESULT_FILE: resultFile,
      RUN_STATE_FILE: path.join(runDir, 'run-state.json'),
      FORCE_COLOR: '0',
    };

    const startTime = new Date();
    logger.info(`>>> ${id}: starting (${config.browser}, ${config.headless ? 'headless' : 'headed'})`);
    const exitCode = await new Promise<number>((resolve) => {
      const child = spawn(process.execPath, [cli, 'test', `tests/${id}/${id}.spec.ts`, '--config', 'playwright.config.ts'], {
        cwd: ROOT,
        env,
      });
      const log = fs.createWriteStream(logFile);
      const sink = (chunk: Buffer) => log.write(redact(chunk.toString()));
      child.stdout.on('data', sink);
      child.stderr.on('data', sink);
      child.on('error', (e) => {
        log.write(`Failed to start Playwright: ${e.message}\n`);
        resolve(1);
      });
      child.on('close', (code) => log.end(() => resolve(code ?? 1)));
    });
    const endTime = new Date();

    const files = walk(artifacts);
    const evidence: Evidence = {
      screenshots: files.filter((f) => f.endsWith('.png')),
      traces: files.filter((f) => f.endsWith('.zip')),
      videos: files.filter((f) => f.endsWith('.webm')),
      logs: [logFile, resultFile].filter((f) => fs.existsSync(f)),
      playwrightReport: fs.existsSync(path.join(htmlDir, 'index.html')) ? path.join(htmlDir, 'index.html') : undefined,
    };

    const result = readJson(resultFile) as { loginStatus?: LoginStatus; loginError?: string; blockedReason?: string } | undefined;
    const report = readJson(jsonFile);
    const parsed = report ? jsonFailures(report) : undefined;
    const loginStatus: LoginStatus = result?.loginStatus ?? 'NOT_RUN';

    let status: CaseOutcome['status'];
    let failureDetails = '';
    if (loginStatus === 'FAILED') {
      status = 'BLOCKED';
      failureDetails = `Login failed before the test steps could run. ${result?.loginError ?? ''}`.trim();
    } else if (result?.blockedReason) {
      status = 'BLOCKED';
      failureDetails = `Prerequisite not met: ${result.blockedReason}`;
    } else if (exitCode === 0 && parsed && parsed.unexpected === 0 && parsed.expected >= 1) {
      status = 'PASSED';
    } else {
      status = 'FAILED';
      failureDetails = redact(
        parsed?.errors.length
          ? parsed.errors.join('\n---\n').slice(0, 2000)
          : `Playwright exited with code ${exitCode} and produced no usable report. See playwright.log.`,
      );
    }

    logger.info(`<<< ${id}: ${status} in ${((endTime.getTime() - startTime.getTime()) / 1000).toFixed(1)}s`);
    return {
      status,
      loginStatus,
      startTime: startTime.toISOString(),
      endTime: endTime.toISOString(),
      durationMs: endTime.getTime() - startTime.getTime(),
      failureDetails: failureDetails || undefined,
      evidence,
    };
  };
}
