import * as fs from 'node:fs';
import * as path from 'node:path';
import { redact } from '../src/core/logger';
import type { SessionRole } from '../pages/types/dealer.types';

export type LogLevel = 'INFO' | 'PASS' | 'FAIL' | 'WARN';

export interface LogEntry {
  timestamp: string;
  level: LogLevel;
  scenario: string;
  role: SessionRole | 'n/a';
  message: string;
  expected?: string;
  actual?: string;
}

/** Structured scenario logger. Everything passes through redact(), so registered secrets never reach a log. */
export class ScenarioLogger {
  readonly entries: LogEntry[] = [];
  /** Called on every FAIL (screenshot of the page where the check failed); see RoleSessions. */
  private failHook?: (role: SessionRole | 'n/a', message: string) => Promise<void>;
  private readonly pending: Promise<void>[] = [];

  constructor(
    private readonly scenario: string,
    readonly file: string,
  ) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '');
  }

  private write(level: LogLevel, role: SessionRole | 'n/a', message: string, expected?: string, actual?: string): void {
    const entry: LogEntry = {
      timestamp: new Date().toISOString(),
      level,
      scenario: this.scenario,
      role,
      message: redact(message),
      expected: expected === undefined ? undefined : redact(expected),
      actual: actual === undefined ? undefined : redact(actual),
    };
    this.entries.push(entry);
    const detail = entry.expected !== undefined || entry.actual !== undefined ? ` | expected="${entry.expected ?? ''}" actual="${entry.actual ?? ''}"` : '';
    const line = `${entry.timestamp} [${level}] [${this.scenario}] [${role}] ${entry.message}${detail}`;
    console.log(line);
    fs.appendFileSync(this.file, line + '\n');
  }

  info(role: SessionRole | 'n/a', message: string): void {
    this.write('INFO', role, message);
  }
  pass(role: SessionRole | 'n/a', message: string, expected?: string, actual?: string): void {
    this.write('PASS', role, message, expected, actual);
  }
  fail(role: SessionRole | 'n/a', message: string, expected?: string, actual?: string): void {
    this.write('FAIL', role, message, expected, actual);
    if (this.failHook) this.pending.push(this.failHook(role, redact(message)).catch(() => undefined));
  }
  onFail(hook: (role: SessionRole | 'n/a', message: string) => Promise<void>): void {
    this.failHook = hook;
  }
  /** Waits for the failure screenshots still being taken (call before the pages close). */
  async flush(): Promise<void> {
    await Promise.allSettled(this.pending.splice(0));
  }
  warn(role: SessionRole | 'n/a', message: string): void {
    this.write('WARN', role, message);
  }
}
