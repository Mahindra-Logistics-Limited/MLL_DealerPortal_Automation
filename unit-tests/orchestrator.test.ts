import { describe, expect, it } from 'vitest';
import { exitCodeFor, orchestrate } from '../src/core/orchestrator';
import type { CaseOutcome, PlanItem } from '../src/core/types';
import { outcome, record } from './helpers';

const item = (id: string, order: number, over: Partial<PlanItem> = {}): PlanItem => ({
  order,
  flowSequence: 1,
  flowName: 'Flow',
  testCaseId: id,
  record: record(id),
  dependsOn: [],
  preflight: { status: 'READY' },
  ...over,
});

/** Fake runner: records the call order and answers from a table. */
const fakeRunner = (answers: Record<string, CaseOutcome['status']>) => {
  const calls: string[] = [];
  return {
    calls,
    run: async (p: PlanItem) => {
      calls.push(p.testCaseId);
      return outcome(answers[p.testCaseId] ?? 'PASSED');
    },
  };
};

describe('execution orchestration', () => {
  it('runs cases strictly in plan order and preserves that order in results', async () => {
    const r = fakeRunner({});
    const results = await orchestrate([item('A', 1), item('B', 2), item('C', 3)], { stopOnFailure: false }, r.run);
    expect(r.calls).toEqual(['A', 'B', 'C']);
    expect(results.map((x) => x.testCaseId)).toEqual(['A', 'B', 'C']);
    expect(exitCodeFor(results)).toBe(0);
  });

  it('continues after a failure when stopOnFailure is false', async () => {
    const r = fakeRunner({ A: 'FAILED' });
    const results = await orchestrate([item('A', 1), item('B', 2)], { stopOnFailure: false }, r.run);
    expect(r.calls).toEqual(['A', 'B']);
    expect(results.map((x) => x.executionStatus)).toEqual(['FAILED', 'PASSED']);
    expect(exitCodeFor(results)).toBe(1);
  });

  it('skips the rest and says why when stopOnFailure is true', async () => {
    const r = fakeRunner({ A: 'FAILED' });
    const results = await orchestrate([item('A', 1), item('B', 2), item('C', 3)], { stopOnFailure: true }, r.run);
    expect(r.calls).toEqual(['A']);
    expect(results[1]).toMatchObject({ executionStatus: 'SKIPPED', skippedBecauseOfFailure: true });
    expect(results[1].skippedReason).toContain('A');
    expect(results[2].executionStatus).toBe('SKIPPED');
  });

  it('treats a login BLOCKED result as a failure for stopOnFailure', async () => {
    const r = fakeRunner({ A: 'BLOCKED' });
    const results = await orchestrate([item('A', 1), item('B', 2)], { stopOnFailure: true }, r.run);
    expect(results.map((x) => x.executionStatus)).toEqual(['BLOCKED', 'SKIPPED']);
    expect(results[0].loginStatus).toBe('FAILED');
  });

  it('never runs cases that are not READY and reports their status', async () => {
    const r = fakeRunner({});
    const plan = [
      item('A', 1, { preflight: { status: 'NOT_APPROVED', reason: 'draft' } }),
      item('B', 2, { preflight: { status: 'NOT_AUTOMATED', reason: 'no spec' } }),
      item('C', 3, { preflight: { status: 'REAPPROVAL_REQUIRED', reason: 'changed' } }),
      item('D', 4),
    ];
    const results = await orchestrate(plan, { stopOnFailure: true }, r.run);
    expect(r.calls).toEqual(['D']); // unapproved/unautomated do not trigger stopOnFailure
    expect(results.map((x) => x.executionStatus)).toEqual(['NOT_APPROVED', 'NOT_AUTOMATED', 'REAPPROVAL_REQUIRED', 'PASSED']);
    expect(exitCodeFor(results)).toBe(1);
  });

  it('blocks a case whose dependency did not pass, without running it', async () => {
    const r = fakeRunner({ A: 'FAILED' });
    const results = await orchestrate([item('A', 1), item('B', 2, { dependsOn: ['A'] }), item('C', 3)], { stopOnFailure: false }, r.run);
    expect(r.calls).toEqual(['A', 'C']);
    expect(results[1]).toMatchObject({ executionStatus: 'BLOCKED', skippedBecauseOfFailure: true });
    expect(results[1].failureDetails).toContain('A (FAILED)');
  });

  it('lets a case run when its dependency passed', async () => {
    const r = fakeRunner({});
    await orchestrate([item('A', 1), item('B', 2, { dependsOn: ['A'] })], { stopOnFailure: false }, r.run);
    expect(r.calls).toEqual(['A', 'B']);
  });

  it('records each outcome before starting the next case', async () => {
    const seen: string[] = [];
    const order: string[] = [];
    await orchestrate(
      [item('A', 1), item('B', 2)],
      { stopOnFailure: false },
      async (p) => {
        order.push(`start ${p.testCaseId}`, `recorded so far: ${seen.join(',') || 'none'}`);
        return outcome('PASSED');
      },
      (row) => seen.push(row.testCaseId),
    );
    expect(order).toEqual(['start A', 'recorded so far: none', 'start B', 'recorded so far: A']);
  });

  it('turns a runner crash into a FAILED result instead of aborting the run', async () => {
    const results = await orchestrate([item('A', 1), item('B', 2)], { stopOnFailure: false }, async (p) => {
      if (p.testCaseId === 'A') throw new Error('spawn failed');
      return outcome('PASSED');
    });
    expect(results[0]).toMatchObject({ executionStatus: 'FAILED' });
    expect(results[0].failureDetails).toContain('spawn failed');
    expect(results[1].executionStatus).toBe('PASSED');
  });

  it('exits non-zero for an empty selection', () => {
    expect(exitCodeFor([])).toBe(1);
  });
});
