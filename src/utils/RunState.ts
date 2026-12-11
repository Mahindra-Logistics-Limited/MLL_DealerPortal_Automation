import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * Small key/value file for data that one test case produces and a later one needs (e.g. the indent number).
 * Later cases must still VERIFY the data exists in the application; this file only tells them what to look for.
 */
export class RunState {
  constructor(private readonly file = process.env.RUN_STATE_FILE ?? path.join('.run-state', 'local.json')) {}

  private read(): Record<string, string> {
    return fs.existsSync(this.file) ? JSON.parse(fs.readFileSync(this.file, 'utf8')) : {};
  }

  set(key: string, value: string): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify({ ...this.read(), [key]: value }, null, 2));
  }

  get(key: string): string | undefined {
    return this.read()[key];
  }
}
