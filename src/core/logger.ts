import * as fs from 'node:fs';
import * as path from 'node:path';

const secrets = new Set<string>();

/** Register a value (e.g. the password) that must never appear in logs or error messages. */
export function registerSecret(value: string | undefined): void {
  if (value && value.length >= 3) secrets.add(value);
}

export function redact(text: string): string {
  let out = text;
  for (const s of secrets) out = out.split(s).join('***');
  return out;
}

export class Logger {
  constructor(private readonly file?: string) {
    if (file) fs.mkdirSync(path.dirname(file), { recursive: true });
  }

  private write(level: string, msg: string): void {
    const line = `${new Date().toISOString()} [${level}] ${redact(msg)}`;
    console.log(line);
    if (this.file) fs.appendFileSync(this.file, line + '\n');
  }
  info(msg: string): void {
    this.write('INFO', msg);
  }
  warn(msg: string): void {
    this.write('WARN', msg);
  }
  error(msg: string): void {
    this.write('ERROR', msg);
  }
}
