import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { normalizeStatus, readWorkbook } from '../src/core/excel';

describe('Excel reader', () => {
  it('maps Status text to approval statuses; blank means DRAFT', () => {
    expect(normalizeStatus('Approved')).toBe('APPROVED');
    expect(normalizeStatus('in review')).toBe('IN_REVIEW');
    expect(normalizeStatus('Needs Clarification')).toBe('NEEDS_CLARIFICATION');
    expect(normalizeStatus('')).toBe('DRAFT');
    expect(normalizeStatus('maybe')).toBe('UNKNOWN');
  });

  it('reads the company template format (sample file)', async () => {
    const rows = await readWorkbook(path.resolve(__dirname, '..', 'templates', 'Company_TestCase_Template.xlsx'));
    expect(rows.length).toBe(82);
    expect(rows[0]).toMatchObject({ id: 'DB-01', priority: 'P0', status: 'DRAFT' });
    expect(rows[10].steps).toContain('\n'); // multi-line steps are preserved
  });
});
