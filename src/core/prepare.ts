import * as path from 'node:path';
import { loadExecutionConfig, parseExecutionConfig, type ExecutionConfig } from './config';
import { loadLock } from './approvals';
import { readAllTestCases } from './excel';
import { buildPlan } from './planner';
import type { PlanItem } from './types';

export const ROOT = path.resolve(__dirname, '..', '..');

export interface CliOptions {
  config: string;
  headless?: boolean;
  browser?: string;
  suite?: string;
  ids?: string[];
  stopOnFailure?: boolean;
}

export function parseArgs(argv: string[]): CliOptions {
  const opts: CliOptions = { config: path.join(ROOT, 'config', 'execution-config.json') };
  for (const arg of argv) {
    const [key, value] = arg.split('=');
    if (key === '--headed') opts.headless = false;
    else if (key === '--headless') opts.headless = true;
    else if (key === '--stop-on-failure') opts.stopOnFailure = true;
    else if (key === '--continue-on-failure') opts.stopOnFailure = false;
    else if (key === '--config') opts.config = path.resolve(value);
    else if (key === '--browser') opts.browser = value;
    else if (key === '--suite') opts.suite = value;
    else if (key === '--ids') opts.ids = value.split(',').map((s) => s.trim()).filter(Boolean);
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

/** Config file + command line overrides, validated again after the overrides. */
export function resolveConfig(opts: CliOptions): ExecutionConfig {
  const base = loadExecutionConfig(opts.config);
  return parseExecutionConfig({
    ...base,
    headless: opts.headless ?? base.headless,
    browser: opts.browser ?? base.browser,
    stopOnFailure: opts.stopOnFailure ?? base.stopOnFailure,
    selection: {
      suite: opts.suite ?? base.selection.suite,
      testCaseIds: opts.ids ?? base.selection.testCaseIds,
    },
  });
}

export async function preparePlan(opts: CliOptions): Promise<{ config: ExecutionConfig; plan: PlanItem[] }> {
  const config = resolveConfig(opts);
  const records = await readAllTestCases(path.join(ROOT, 'testcases'));
  const lock = loadLock(path.join(ROOT, 'approvals', 'approval-lock.json'));
  const plan = buildPlan({ config, records, lock, rootDir: ROOT });
  return { config, plan };
}
