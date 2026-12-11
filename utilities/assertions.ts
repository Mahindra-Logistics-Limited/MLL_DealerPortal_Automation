import type { ScenarioLogger } from './logger';
import type { SessionRole, ValidationResult, ValidationStatus } from '../pages/types/dealer.types';

const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();

/** True when the displayed text equals the expected text ignoring case and extra spaces. */
export function sameText(expected: string, actual: string | undefined): boolean {
  return actual !== undefined && norm(expected) === norm(actual);
}

/** Yes/No fields: accepts the usual spellings of a boolean. */
export function sameBoolean(expected: boolean, actual: string | undefined): boolean {
  if (actual === undefined) return false;
  const a = norm(actual);
  const yes = ['yes', 'y', 'true', '1'];
  const no = ['no', 'n', 'false', '0'];
  return expected ? yes.includes(a) : no.includes(a);
}

/**
 * Collects every check of a step so one run reports ALL differences, not just the first.
 * Distinguishes a wrong value (FAIL) from a field that is not on the screen (NOT_DISPLAYED)
 * and from a check whose caption was never supplied (NOT_CONFIGURED).
 */
export class ValidationCollector {
  readonly results: ValidationResult[] = [];

  constructor(
    private readonly log: ScenarioLogger,
    private readonly role: SessionRole | 'n/a',
    private readonly area: string,
  ) {}

  private add(field: string, expected: string, actual: string, status: ValidationStatus, note?: string): void {
    this.results.push({ role: this.role, area: this.area, field, expected, actual, status, note });
    const msg = `${this.area}: ${field}${note ? ` (${note})` : ''}`;
    if (status === 'PASS') this.log.pass(this.role, msg, expected, actual);
    else if (status === 'NOT_CONFIGURED') this.log.warn(this.role, `${msg} - NOT VALIDATED`);
    else this.log.fail(this.role, `${msg} - ${status}`, expected, actual);
  }

  text(field: string, expected: string, actual: string | undefined, requiredOnScreen = true): void {
    if (actual === undefined || actual === '') {
      this.add(field, expected, '(not displayed)', requiredOnScreen ? 'NOT_DISPLAYED' : 'NOT_CONFIGURED', 'field not found on screen');
    } else {
      this.add(field, expected, actual, sameText(expected, actual) ? 'PASS' : 'FAIL');
    }
  }

  /** Partial match: passes when one text contains the other (ignoring case and spaces), e.g. "ACME" vs "ACME (CODE)". */
  partialText(field: string, expected: string, actual: string | undefined, requiredOnScreen = true): void {
    if (actual === undefined || actual === '') {
      this.add(field, expected, '(not displayed)', requiredOnScreen ? 'NOT_DISPLAYED' : 'NOT_CONFIGURED', 'field not found on screen');
      return;
    }
    const compact = (t: string) => t.replace(/\s+/g, '').toLowerCase();
    const e = compact(expected);
    const a = compact(actual);
    this.add(field, expected, actual, e !== '' && (a.includes(e) || e.includes(a)) ? 'PASS' : 'FAIL', 'partial match');
  }

  boolean(field: string, expected: boolean, actual: string | undefined): void {
    const exp = expected ? 'Yes' : 'No';
    if (actual === undefined || actual === '') this.add(field, exp, '(not displayed)', 'NOT_DISPLAYED', 'field not found on screen');
    else this.add(field, exp, actual, sameBoolean(expected, actual) ? 'PASS' : 'FAIL');
  }

  /** For values that are compared after normalising (dates/times) - the caller decides pass/fail. */
  custom(field: string, expected: string, actual: string, ok: boolean, note?: string): void {
    this.add(field, expected, actual, ok ? 'PASS' : 'FAIL', note);
  }

  notConfigured(field: string, why: string): void {
    this.add(field, '(not supplied)', '(not checked)', 'NOT_CONFIGURED', why);
  }

  get failures(): ValidationResult[] {
    return this.results.filter((r) => r.status === 'FAIL' || r.status === 'NOT_DISPLAYED');
  }

  get warnings(): ValidationResult[] {
    return this.results.filter((r) => r.status === 'NOT_CONFIGURED');
  }

  /** Prints every mismatching field with its expected and actual value in the terminal. */
  private printMismatchTable(): void {
    const rows = this.failures.map((f) => ({ field: f.field, expected: f.expected, actual: f.actual, status: f.status }));
    const width = (key: 'field' | 'expected' | 'actual' | 'status', head: string) => Math.min(60, Math.max(head.length, ...rows.map((r) => r[key].length)));
    const w = { field: width('field', 'FIELD'), expected: width('expected', 'EXPECTED'), actual: width('actual', 'ACTUAL'), status: width('status', 'STATUS') };
    const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s).padEnd(n);
    const line = (a: string, b: string, c: string, d: string) => `| ${cut(a, w.field)} | ${cut(b, w.expected)} | ${cut(c, w.actual)} | ${cut(d, w.status)} |`;
    const bar = `+-${'-'.repeat(w.field)}-+-${'-'.repeat(w.expected)}-+-${'-'.repeat(w.actual)}-+-${'-'.repeat(w.status)}-+`;
    console.error(
      [`\n${this.area} - ${this.failures.length} field(s) do not match (role: ${this.role})`, bar, line('FIELD', 'EXPECTED', 'ACTUAL', 'STATUS'), bar, ...rows.map((r) => line(r.field, r.expected, r.actual, r.status)), bar].join('\n'),
    );
  }

  /** Throws one error listing every failed check. NOT_CONFIGURED never fails the step but stays visible. */
  assertNoFailures(): void {
    if (!this.failures.length) return;
    const lines = this.failures.map((f) => `${f.field}: expected "${f.expected}", actual "${f.actual}" [${f.status}]`);
    this.printMismatchTable();
    throw new Error(`${this.area} validation failed for ${this.role}:\n - ${lines.join('\n - ')}`);
  }
}
