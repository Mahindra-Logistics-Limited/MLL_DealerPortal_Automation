import { contentHash } from '../src/core/approvals';
import type { ApprovalLock, CaseOutcome, TestCaseRecord } from '../src/core/types';

export const baseConfig = () => ({
  executionMode: 'sequential',
  browser: 'chrome',
  headless: true,
  loginBeforeEachTest: true,
  stopOnFailure: false,
  testTimeoutMs: 60000,
  selection: { suite: 'all', testCaseIds: [] as string[] },
  suites: { smoke: ['A1'], regression: ['A1', 'B1'] },
  dependencies: {} as Record<string, string[]>,
  flows: [
    { sequence: 2, name: 'Second', enabled: true, testCases: ['B1', 'B2'] },
    { sequence: 1, name: 'First', enabled: true, testCases: ['A1'] },
    { sequence: 3, name: 'Off', enabled: false, testCases: ['C1'] },
  ],
});

export const record = (id: string, status = 'APPROVED'): TestCaseRecord => ({
  id,
  category: 'Positive',
  priority: 'P0',
  title: `Title ${id}`,
  preconditions: 'pre',
  steps: '1. do',
  expected: 'ok',
  status: status as TestCaseRecord['status'],
  rawStatus: status,
  remarks: '',
  sourceFile: 'x.xlsx',
  rowNumber: 3,
});

export const lockFor = (...records: TestCaseRecord[]): ApprovalLock => ({
  version: 1,
  approvals: Object.fromEntries(
    records.map((r) => [r.id, { hash: contentHash(r), approvedAt: 't', approvedBy: 'me', sourceFile: 'x.xlsx' }]),
  ),
});

export const outcome = (status: CaseOutcome['status']): CaseOutcome => ({
  status,
  loginStatus: status === 'BLOCKED' ? 'FAILED' : 'PASSED',
  startTime: 's',
  endTime: 'e',
  durationMs: 1,
  failureDetails: status === 'PASSED' ? undefined : 'boom',
  evidence: { screenshots: [], traces: [], videos: [], logs: [] },
});
