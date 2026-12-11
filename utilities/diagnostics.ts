import type { Page } from '@playwright/test';
import { redact } from '../src/core/logger';
import { safeUrl } from './ui';

/**
 * Collects browser-side problems for the failure report: console errors, uncaught page errors, failed requests and
 * HTTP errors. Only URLs without query strings are recorded, and no headers, cookies or bodies, so tokens stay out.
 */
export class Diagnostics {
  private readonly lines: string[] = [];

  constructor(private readonly role: string) {}

  private add(line: string): void {
    if (this.lines.length < 500) this.lines.push(redact(`${new Date().toISOString()} ${line}`));
  }

  watch(page: Page): void {
    page.on('console', (m) => {
      if (m.type() === 'error' || m.type() === 'warning') this.add(`console.${m.type()}: ${m.text().slice(0, 500)}`);
    });
    page.on('pageerror', (e) => this.add(`pageerror: ${e.message.slice(0, 500)}`));
    page.on('requestfailed', (r) => this.add(`request failed: ${r.method()} ${safeUrl(r.url())} - ${r.failure()?.errorText ?? 'unknown'}`));
    page.on('response', (r) => {
      if (r.status() >= 400) this.add(`HTTP ${r.status()}: ${r.request().method()} ${safeUrl(r.url())}`);
    });
  }

  toText(currentUrl: string, title: string): string {
    return [`role: ${this.role}`, `page: ${safeUrl(currentUrl)}`, `title: ${title}`, '', ...this.lines].join('\n');
  }
}
