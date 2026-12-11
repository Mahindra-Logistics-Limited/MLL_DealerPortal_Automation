import * as fs from 'node:fs';
import * as path from 'node:path';
import { ConfigError, type ExecutionConfig } from './config';
import { checkApproval } from './approvals';
import type { ApprovalLock, PlanItem, TestCaseRecord } from './types';

/** Tiny file-system interface so unit tests do not need real files. */
export interface FsLike {
  exists(p: string): boolean;
  read(p: string): string;
}
export const realFs: FsLike = {
  exists: (p) => fs.existsSync(p),
  read: (p) => fs.readFileSync(p, 'utf8'),
};

export function classPath(root: string, id: string): string {
  return path.join(root, 'tests', id, `${id}.class.ts`);
}
export function specPath(root: string, id: string): string {
  return path.join(root, 'tests', id, `${id}.spec.ts`);
}

/**
 * Convention: tests/<ID>/<ID>.class.ts and tests/<ID>/<ID>.spec.ts.
 * The class must declare `testCaseId = '<ID>'` and the spec must import that class.
 */
export function checkAutomation(
  id: string,
  root: string,
  files: FsLike,
): { status: 'READY' | 'NOT_AUTOMATED' | 'BLOCKED'; reason?: string } {
  const cls = classPath(root, id);
  const spec = specPath(root, id);
  const missing = [files.exists(cls) ? '' : `tests/${id}/${id}.class.ts`, files.exists(spec) ? '' : `tests/${id}/${id}.spec.ts`].filter(Boolean);
  if (missing.length) return { status: 'NOT_AUTOMATED', reason: `Missing automation file(s): ${missing.join(', ')}` };

  const idLiteral = new RegExp(`testCaseId\\s*=\\s*['"]${id}['"]`);
  if (!idLiteral.test(files.read(cls))) {
    return { status: 'BLOCKED', reason: `Mapping error: ${id}.class.ts does not declare testCaseId = '${id}'` };
  }
  const specText = files.read(spec);
  if (!specText.includes(`./${id}.class`)) {
    return { status: 'BLOCKED', reason: `Mapping error: ${id}.spec.ts does not import ./${id}.class` };
  }
  return { status: 'READY' };
}

/** Applies flow sequence, enabled flag, suite and explicit-ID selection. Returns IDs with their flow. */
export function selectCases(config: ExecutionConfig): { flowSequence: number; flowName: string; id: string }[] {
  const enabled = [...config.flows].filter((f) => f.enabled).sort((a, b) => a.sequence - b.sequence);
  const suiteIds = config.selection.suite === 'all' ? null : config.suites[config.selection.suite];
  const wanted = config.selection.testCaseIds;

  const known = new Set(enabled.flatMap((f) => f.testCases));
  const unknown = wanted.filter((id) => !known.has(id));
  if (unknown.length) {
    throw new ConfigError([`selection.testCaseIds not found in any enabled flow: ${unknown.join(', ')}`]);
  }

  const out: { flowSequence: number; flowName: string; id: string }[] = [];
  for (const flow of enabled) {
    for (const id of flow.testCases) {
      if (suiteIds && !suiteIds.includes(id)) continue;
      if (wanted.length && !wanted.includes(id)) continue;
      out.push({ flowSequence: flow.sequence, flowName: flow.name, id });
    }
  }
  return out;
}

export function buildPlan(args: {
  config: ExecutionConfig;
  records: Map<string, TestCaseRecord>;
  lock: ApprovalLock;
  rootDir: string;
  files?: FsLike;
}): PlanItem[] {
  const files = args.files ?? realFs;
  return selectCases(args.config).map((c, i): PlanItem => {
    const record = args.records.get(c.id);
    const base = {
      order: i + 1,
      flowSequence: c.flowSequence,
      flowName: c.flowName,
      testCaseId: c.id,
      record,
      dependsOn: args.config.dependencies[c.id] ?? [],
    };
    if (!record) {
      return { ...base, preflight: { status: 'NOT_FOUND', reason: `${c.id} is not in any workbook under testcases/` } };
    }
    const approval = checkApproval(record, args.lock);
    if (!approval.ok) return { ...base, preflight: { status: approval.status, reason: approval.reason } };

    const automation = checkAutomation(c.id, args.rootDir, files);
    if (automation.status !== 'READY') return { ...base, preflight: { status: automation.status, reason: automation.reason } };
    return { ...base, preflight: { status: 'READY' } };
  });
}
