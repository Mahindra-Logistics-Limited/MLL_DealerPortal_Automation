import { describe, expect, it } from 'vitest';
import { ConfigError, orderedEnabledIds, parseExecutionConfig } from '../src/core/config';
import { baseConfig } from './helpers';

describe('configuration validation', () => {
  it('accepts a valid config and applies defaults', () => {
    const { testTimeoutMs, ...rest } = baseConfig();
    expect(parseExecutionConfig(rest).testTimeoutMs).toBe(60000);
  });

  it('rejects unknown keys, bad browser and non-sequential mode', () => {
    expect(() => parseExecutionConfig({ ...baseConfig(), surprise: 1 })).toThrow(ConfigError);
    expect(() => parseExecutionConfig({ ...baseConfig(), browser: 'netscape' })).toThrow(/browser/);
    expect(() => parseExecutionConfig({ ...baseConfig(), executionMode: 'parallel' })).toThrow(/executionMode/);
  });

  it('requires login before every test', () => {
    expect(() => parseExecutionConfig({ ...baseConfig(), loginBeforeEachTest: false })).toThrow(/loginBeforeEachTest/);
  });

  it('rejects unsafe test case IDs (path traversal)', () => {
    const c = baseConfig();
    c.flows[0].testCases = ['../evil'];
    expect(() => parseExecutionConfig(c)).toThrow(/letters, digits/);
  });

  it('rejects duplicate flow sequence numbers and duplicate test cases', () => {
    const dupSeq = baseConfig();
    dupSeq.flows[1].sequence = 2;
    expect(() => parseExecutionConfig(dupSeq)).toThrow(/Duplicate flow sequence/);

    const dupId = baseConfig();
    dupId.flows[0].testCases = ['A1', 'B1'];
    expect(() => parseExecutionConfig(dupId)).toThrow(/more than once/);
  });

  it('rejects a dependency that is configured to run later', () => {
    const c = baseConfig();
    c.dependencies = { A1: ['B1'] };
    expect(() => parseExecutionConfig(c)).toThrow(/A1 depends on B1/);
  });

  it('orders enabled flows by sequence, not by file order, and skips disabled flows', () => {
    expect(orderedEnabledIds(parseExecutionConfig(baseConfig()))).toEqual(['A1', 'B1', 'B2']);
  });
});
