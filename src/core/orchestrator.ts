import type { CaseOutcome, ExecutionStatus, PlanItem, ResultRow } from './types';

/** Runs one READY test case and reports what happened. The real one starts Playwright; tests pass a fake. */
export type CaseRunner = (item: PlanItem) => Promise<CaseOutcome>;

const emptyRow = (item: PlanItem, status: ExecutionStatus, reason: string): ResultRow => {
  const now = new Date().toISOString();
  return {
    order: item.order,
    flowSequence: item.flowSequence,
    flowName: item.flowName,
    testCaseId: item.testCaseId,
    description: item.record?.title ?? '',
    approvalStatus: item.record?.status ?? 'NOT_FOUND',
    executionStatus: status,
    loginStatus: 'NOT_RUN',
    startTime: now,
    endTime: now,
    durationMs: 0,
    failureDetails: reason,
    screenshots: [],
    traces: [],
    videos: [],
    logs: [],
    playwrightReport: '',
    skippedBecauseOfFailure: false,
    skippedReason: '',
  };
};

const isFailure = (s: ExecutionStatus) => s === 'FAILED' || s === 'BLOCKED';

/**
 * Walks the plan strictly in order. Each case finishes (and its result is recorded) before the next starts.
 * - Cases that are not READY are reported, never run.
 * - A case whose configured dependency did not PASS in this run is BLOCKED.
 * - With stopOnFailure, the first FAILED/BLOCKED case makes every later case SKIPPED.
 */
export async function orchestrate(
  plan: PlanItem[],
  options: { stopOnFailure: boolean },
  runCase: CaseRunner,
  onResult: (row: ResultRow) => void = () => undefined,
): Promise<ResultRow[]> {
  const results: ResultRow[] = [];
  const statusById = new Map<string, ExecutionStatus>();
  let stoppedBy: string | null = null;

  const record = (row: ResultRow) => {
    results.push(row);
    statusById.set(row.testCaseId, row.executionStatus);
    onResult(row);
    if (options.stopOnFailure && !stoppedBy && isFailure(row.executionStatus)) stoppedBy = row.testCaseId;
  };

  for (const item of plan) {
    if (stoppedBy) {
      const row = emptyRow(item, 'SKIPPED', `Skipped because ${stoppedBy} failed and stopOnFailure is true`);
      row.skippedBecauseOfFailure = true;
      row.skippedReason = `Previous failure: ${stoppedBy}`;
      record(row);
      continue;
    }

    if (item.preflight.status !== 'READY') {
      record(emptyRow(item, item.preflight.status as ExecutionStatus, item.preflight.reason ?? ''));
      continue;
    }

    const inPlan = new Set(plan.map((p) => p.testCaseId));
    const unmet = item.dependsOn.filter((d) => inPlan.has(d) && statusById.get(d) !== 'PASSED');
    if (unmet.length) {
      const detail = unmet.map((d) => `${d} (${statusById.get(d) ?? 'not run'})`).join(', ');
      const row = emptyRow(item, 'BLOCKED', `Dependency did not pass: ${detail}`);
      row.skippedBecauseOfFailure = true;
      row.skippedReason = `Dependency: ${detail}`;
      record(row);
      continue;
    }

    let outcome: CaseOutcome;
    try {
      outcome = await runCase(item);
    } catch (e) {
      const row = emptyRow(item, 'FAILED', `Runner error: ${(e as Error).message}`);
      record(row);
      continue;
    }
    record({
      ...emptyRow(item, outcome.status, outcome.failureDetails ?? ''),
      loginStatus: outcome.loginStatus,
      startTime: outcome.startTime,
      endTime: outcome.endTime,
      durationMs: outcome.durationMs,
      screenshots: outcome.evidence.screenshots,
      traces: outcome.evidence.traces,
      videos: outcome.evidence.videos,
      logs: outcome.evidence.logs,
      playwrightReport: outcome.evidence.playwrightReport ?? '',
    });
  }
  return results;
}

/** 0 = everything selected ran and passed. 1 = something failed, was blocked, or could not run. */
export function exitCodeFor(results: ResultRow[]): number {
  if (results.length === 0) return 1; // an empty selection is a configuration problem, not a pass
  return results.every((r) => r.executionStatus === 'PASSED') ? 0 : 1;
}
