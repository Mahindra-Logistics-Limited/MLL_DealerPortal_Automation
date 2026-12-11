import * as fs from 'node:fs';
import { z } from 'zod';

const TestCaseId = z.string().regex(/^[A-Za-z0-9_-]+$/, 'Test case IDs may only contain letters, digits, _ and -');

export const ExecutionConfigSchema = z
  .object({
    executionMode: z.literal('sequential'),
    browser: z.enum(['chrome', 'msedge', 'chromium', 'firefox', 'webkit']),
    headless: z.boolean(),
    loginBeforeEachTest: z.literal(true, {
      errorMap: () => ({ message: 'loginBeforeEachTest must be true: every test case logs in first' }),
    }),
    stopOnFailure: z.boolean(),
    testTimeoutMs: z.number().int().positive().default(60000),
    selection: z.object({
      suite: z.enum(['all', 'smoke', 'regression']),
      testCaseIds: z.array(TestCaseId),
    }),
    suites: z.object({
      smoke: z.array(TestCaseId),
      regression: z.array(TestCaseId),
    }),
    dependencies: z.record(TestCaseId, z.array(TestCaseId)).default({}),
    flows: z
      .array(
        z.object({
          sequence: z.number().int().positive(),
          name: z.string().min(1),
          enabled: z.boolean(),
          testCases: z.array(TestCaseId),
        }),
      )
      .min(1),
  })
  .strict();

export type ExecutionConfig = z.infer<typeof ExecutionConfigSchema>;

export class ConfigError extends Error {
  constructor(public readonly problems: string[]) {
    super(`Invalid execution config:\n - ${problems.join('\n - ')}`);
  }
}

/** Validates the shape (schema) and the rules that need the whole file (duplicates, dependency order). */
export function parseExecutionConfig(raw: unknown): ExecutionConfig {
  const parsed = ExecutionConfigSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ConfigError(parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`));
  }
  const config = parsed.data;
  const problems: string[] = [];

  const sequences = config.flows.map((f) => f.sequence);
  const dupSeq = sequences.filter((s, i) => sequences.indexOf(s) !== i);
  if (dupSeq.length) problems.push(`Duplicate flow sequence number(s): ${[...new Set(dupSeq)].join(', ')}`);

  const enabledOrder = orderedEnabledIds(config);
  const dupIds = enabledOrder.filter((id, i) => enabledOrder.indexOf(id) !== i);
  if (dupIds.length) problems.push(`Test case(s) listed more than once in enabled flows: ${[...new Set(dupIds)].join(', ')}`);

  for (const [id, deps] of Object.entries(config.dependencies)) {
    const pos = enabledOrder.indexOf(id);
    if (pos === -1) continue; // not part of this run
    for (const dep of deps) {
      if (dep === id) problems.push(`${id} cannot depend on itself`);
      const depPos = enabledOrder.indexOf(dep);
      if (depPos > pos) problems.push(`${id} depends on ${dep}, but ${dep} is configured to run after it`);
    }
  }

  if (problems.length) throw new ConfigError(problems);
  return config;
}

export function loadExecutionConfig(filePath: string): ExecutionConfig {
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (e) {
    throw new ConfigError([`Cannot read ${filePath}: ${(e as Error).message}`]);
  }
  return parseExecutionConfig(raw);
}

/** Test case IDs of enabled flows, flows sorted by sequence, IDs in configured order. */
export function orderedEnabledIds(config: ExecutionConfig): string[] {
  return [...config.flows]
    .filter((f) => f.enabled)
    .sort((a, b) => a.sequence - b.sequence)
    .flatMap((f) => f.testCases);
}
