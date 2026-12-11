import { describe, expect, it } from 'vitest';
import { checkApproval } from '../src/core/approvals';
import { ConfigError, parseExecutionConfig } from '../src/core/config';
import { buildPlan, checkAutomation, selectCases, type FsLike } from '../src/core/planner';
import { baseConfig, lockFor, record } from './helpers';

/** Fake file system: path -> content. */
const fakeFs = (files: Record<string, string>): FsLike => ({
  exists: (p) => Object.keys(files).some((f) => p.replace(/\\/g, '/').endsWith(f)),
  read: (p) => files[Object.keys(files).find((f) => p.replace(/\\/g, '/').endsWith(f))!],
});
const good = (id: string) => ({
  [`tests/${id}/${id}.class.ts`]: `static readonly testCaseId = '${id}';`,
  [`tests/${id}/${id}.spec.ts`]: `import { ${id} } from './${id}.class';`,
});

describe('approval enforcement', () => {
  it.each(['DRAFT', 'IN_REVIEW', 'REJECTED', 'NEEDS_CLARIFICATION'])('never runs %s', (status) => {
    const r = record('A1', status);
    const check = checkApproval(r, lockFor(r));
    expect(check).toMatchObject({ ok: false, status: 'NOT_APPROVED' });
  });

  it('runs an APPROVED case whose approval is recorded', () => {
    const r = record('A1');
    expect(checkApproval(r, lockFor(r))).toEqual({ ok: true });
  });

  it('requires approval to be recorded, not just typed into the workbook', () => {
    expect(checkApproval(record('A1'), { version: 1, approvals: {} })).toMatchObject({ status: 'REAPPROVAL_REQUIRED' });
  });

  it('requires reapproval when an approved case is changed', () => {
    const original = record('A1');
    const lock = lockFor(original);
    const edited = { ...original, expected: 'something else' };
    expect(checkApproval(edited, lock)).toMatchObject({ ok: false, status: 'REAPPROVAL_REQUIRED' });
  });

  it('ignores Status/Remarks edits when deciding reapproval', () => {
    const original = record('A1');
    expect(checkApproval({ ...original, remarks: 'looked at it' }, lockFor(original))).toEqual({ ok: true });
  });
});

describe('automation presence and mapping', () => {
  it('reports NOT_AUTOMATED when class or spec is missing', () => {
    expect(checkAutomation('A1', '/r', fakeFs({}))).toMatchObject({ status: 'NOT_AUTOMATED' });
    const onlyClass = { 'tests/A1/A1.class.ts': good('A1')['tests/A1/A1.class.ts'] };
    expect(checkAutomation('A1', '/r', fakeFs(onlyClass))).toMatchObject({ status: 'NOT_AUTOMATED', reason: expect.stringContaining('A1.spec.ts') });
  });

  it('reports BLOCKED when the class declares a different ID', () => {
    const files = { ...good('A1'), 'tests/A1/A1.class.ts': `static readonly testCaseId = 'OTHER';` };
    expect(checkAutomation('A1', '/r', fakeFs(files))).toMatchObject({ status: 'BLOCKED' });
  });

  it('reports BLOCKED when the spec does not import its class', () => {
    const files = { ...good('A1'), 'tests/A1/A1.spec.ts': `// empty` };
    expect(checkAutomation('A1', '/r', fakeFs(files))).toMatchObject({ status: 'BLOCKED' });
  });

  it('is READY when both files exist and map to the ID', () => {
    expect(checkAutomation('A1', '/r', fakeFs(good('A1')))).toEqual({ status: 'READY' });
  });
});

describe('plan building and ordering', () => {
  const config = parseExecutionConfig(baseConfig());
  const ids = ['A1', 'B1', 'B2'];
  const records = new Map(ids.map((id) => [id, record(id)]));
  const lock = lockFor(...records.values());
  const files = fakeFs({ ...good('A1'), ...good('B1') }); // B2 has no automation

  it('follows flow sequence then configured order, with sequential numbering', () => {
    const plan = buildPlan({ config, records, lock, rootDir: '/r', files });
    expect(plan.map((p) => [p.order, p.flowSequence, p.testCaseId])).toEqual([
      [1, 1, 'A1'],
      [2, 2, 'B1'],
      [3, 2, 'B2'],
    ]);
  });

  it('does not silently drop approved cases without automation', () => {
    const plan = buildPlan({ config, records, lock, rootDir: '/r', files });
    expect(plan.find((p) => p.testCaseId === 'B2')!.preflight.status).toBe('NOT_AUTOMATED');
  });

  it('reports cases missing from every workbook as NOT_FOUND', () => {
    const plan = buildPlan({ config, records: new Map(), lock, rootDir: '/r', files });
    expect(plan.every((p) => p.preflight.status === 'NOT_FOUND')).toBe(true);
  });

  it('filters by suite while keeping the configured order', () => {
    const c = parseExecutionConfig({ ...baseConfig(), selection: { suite: 'regression', testCaseIds: [] } });
    expect(selectCases(c).map((s) => s.id)).toEqual(['A1', 'B1']);
  });

  it('filters by explicit test case IDs and rejects unknown ones', () => {
    const only = parseExecutionConfig({ ...baseConfig(), selection: { suite: 'all', testCaseIds: ['B2'] } });
    expect(selectCases(only).map((s) => s.id)).toEqual(['B2']);
    const unknown = parseExecutionConfig({ ...baseConfig(), selection: { suite: 'all', testCaseIds: ['C1'] } });
    expect(() => selectCases(unknown)).toThrow(ConfigError); // C1 is in a disabled flow
  });

  it('copies dependencies into the plan', () => {
    const c = parseExecutionConfig({ ...baseConfig(), dependencies: { B1: ['A1'] } });
    const plan = buildPlan({ config: c, records, lock, rootDir: '/r', files });
    expect(plan[1].dependsOn).toEqual(['A1']);
  });
});
