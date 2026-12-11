import { spawn, type ChildProcess } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { getAppEnv } from '../config/env';
import { Logger } from './logger';
import { exitCodeFor, orchestrate } from './orchestrator';
import { makeCaseRunner } from './playwright-runner';
import { parseArgs, preparePlan, ROOT } from './prepare';
import { countByStatus, writeReports } from './reporter';

async function startMockApp(baseUrl: string, logger: Logger): Promise<ChildProcess> {
  const tsx = path.join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  const child = spawn(process.execPath, [tsx, path.join(ROOT, 'mock-app', 'server.ts')], { cwd: ROOT, stdio: 'ignore' });
  for (let i = 0; i < 40; i++) {
    try {
      if ((await fetch(`${baseUrl}/health`)).ok) {
        logger.info(`Mock app is up at ${baseUrl}`);
        return child;
      }
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  child.kill();
  throw new Error(`Mock app did not start at ${baseUrl}`);
}

/** Exit codes: 0 all passed, 1 something failed/blocked/not runnable, 2 configuration or safety error. */
export async function main(argv: string[]): Promise<number> {
  const runId = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-');
  const runsRoot = path.join(ROOT, 'runs');
  const runDir = path.join(runsRoot, runId);
  fs.mkdirSync(runDir, { recursive: true });
  const logger = new Logger(path.join(runDir, 'execution.log'));
  let mock: ChildProcess | undefined;

  try {
    const env = getAppEnv(); // also enforces the production guard
    const { config, plan } = await preparePlan(parseArgs(argv));
    const startedAt = new Date().toISOString();
    logger.info(`Run ${runId} | env=${env.appEnv} url=${env.baseUrl} | ${plan.length} test case(s) selected`);
    plan.forEach((p) => logger.info(`  #${p.order} flow ${p.flowSequence} ${p.testCaseId}: ${p.preflight.status}${p.preflight.reason ? ' - ' + p.preflight.reason : ''}`));

    if (env.appEnv === 'mock') mock = await startMockApp(env.baseUrl, logger);

    const results = await orchestrate(
      plan,
      { stopOnFailure: config.stopOnFailure },
      makeCaseRunner(config, runDir, logger),
      (row) => logger.info(`Recorded ${row.testCaseId}: ${row.executionStatus}${row.failureDetails ? ' | ' + row.failureDetails.split('\n')[0] : ''}`),
    );

    const exitCode = exitCodeFor(results);
    const { html, json } = writeReports(
      {
        runId,
        environment: env.appEnv,
        baseUrl: env.baseUrl,
        browser: config.browser,
        headless: config.headless,
        stopOnFailure: config.stopOnFailure,
        startedAt,
        finishedAt: new Date().toISOString(),
        totals: countByStatus(results),
        exitCode,
        results,
      },
      runsRoot,
      runDir,
    );
    logger.info(`Summary: ${JSON.stringify(countByStatus(results))}`);
    logger.info(`HTML report: ${html}`);
    logger.info(`JSON summary: ${json}`);
    return exitCode;
  } catch (e) {
    logger.error(`Execution aborted: ${(e as Error).message}`);
    return 2;
  } finally {
    mock?.kill();
  }
}
