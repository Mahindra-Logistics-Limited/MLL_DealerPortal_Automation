export type ApprovalStatus =
  | 'DRAFT'
  | 'IN_REVIEW'
  | 'APPROVED'
  | 'REJECTED'
  | 'NEEDS_CLARIFICATION'
  | 'UNKNOWN';

/** One row of the "Test Cases" sheet (Company_TestCase_Template format). */
export interface TestCaseRecord {
  id: string;
  category: string;
  priority: string;
  title: string;
  preconditions: string;
  steps: string;
  expected: string;
  status: ApprovalStatus;
  rawStatus: string;
  remarks: string;
  sourceFile: string;
  rowNumber: number;
}

export type ExecutionStatus =
  | 'PASSED'
  | 'FAILED'
  | 'BLOCKED'
  | 'NOT_AUTOMATED'
  | 'NOT_APPROVED'
  | 'REAPPROVAL_REQUIRED'
  | 'NOT_FOUND'
  | 'SKIPPED';

export type LoginStatus = 'PASSED' | 'FAILED' | 'NOT_RUN';

export interface ApprovalLockEntry {
  hash: string;
  approvedAt: string;
  approvedBy: string;
  sourceFile: string;
}

export interface ApprovalLock {
  version: 1;
  approvals: Record<string, ApprovalLockEntry>;
}

export type PreflightStatus = 'READY' | 'NOT_AUTOMATED' | 'NOT_APPROVED' | 'REAPPROVAL_REQUIRED' | 'NOT_FOUND' | 'BLOCKED';

export interface PlanItem {
  /** Position in the overall run (1-based). */
  order: number;
  flowSequence: number;
  flowName: string;
  testCaseId: string;
  record?: TestCaseRecord;
  dependsOn: string[];
  /** READY means the case may be executed. Anything else is reported without running. */
  preflight: { status: PreflightStatus; reason?: string };
}

export interface Evidence {
  screenshots: string[];
  traces: string[];
  videos: string[];
  logs: string[];
  playwrightReport?: string;
}

export interface CaseOutcome {
  status: 'PASSED' | 'FAILED' | 'BLOCKED';
  loginStatus: LoginStatus;
  startTime: string;
  endTime: string;
  durationMs: number;
  failureDetails?: string;
  evidence: Evidence;
}

export interface ResultRow {
  order: number;
  flowSequence: number;
  flowName: string;
  testCaseId: string;
  description: string;
  approvalStatus: string;
  executionStatus: ExecutionStatus;
  loginStatus: LoginStatus;
  startTime: string;
  endTime: string;
  durationMs: number;
  failureDetails: string;
  screenshots: string[];
  traces: string[];
  videos: string[];
  logs: string[];
  playwrightReport: string;
  skippedBecauseOfFailure: boolean;
  skippedReason: string;
}
