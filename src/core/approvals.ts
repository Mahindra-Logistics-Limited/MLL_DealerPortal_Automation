import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { ApprovalLock, TestCaseRecord } from './types';

/** Hash of every field that defines WHAT is tested. Status and Remarks are not part of it. */
export function contentHash(r: TestCaseRecord): string {
  const parts = [r.id, r.category, r.priority, r.title, r.preconditions, r.steps, r.expected].map((p) =>
    p.replace(/\r\n/g, '\n').trim(),
  );
  return crypto.createHash('sha256').update(parts.join('␟')).digest('hex');
}

export function loadLock(file: string): ApprovalLock {
  if (!fs.existsSync(file)) return { version: 1, approvals: {} };
  return JSON.parse(fs.readFileSync(file, 'utf8')) as ApprovalLock;
}

export function saveLock(file: string, lock: ApprovalLock): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(lock, null, 2) + '\n');
}

export type ApprovalCheck =
  | { ok: true }
  | { ok: false; status: 'NOT_APPROVED' | 'REAPPROVAL_REQUIRED'; reason: string };

/**
 * A case may run only when: Status is APPROVED in the workbook AND the approval was recorded
 * (npm run approve) AND the test content has not changed since then.
 */
export function checkApproval(record: TestCaseRecord, lock: ApprovalLock): ApprovalCheck {
  if (record.status !== 'APPROVED') {
    return {
      ok: false,
      status: 'NOT_APPROVED',
      reason: `Status is ${record.rawStatus || 'blank'} (${record.status}); only APPROVED cases run`,
    };
  }
  const entry = lock.approvals[record.id];
  if (!entry) {
    return {
      ok: false,
      status: 'REAPPROVAL_REQUIRED',
      reason: `Marked APPROVED but the approval is not recorded. Run: npm run approve -- --ids ${record.id}`,
    };
  }
  if (entry.hash !== contentHash(record)) {
    return {
      ok: false,
      status: 'REAPPROVAL_REQUIRED',
      reason: `Test case content changed after approval on ${entry.approvedAt}. Review it, then run: npm run approve -- --ids ${record.id}`,
    };
  }
  return { ok: true };
}
