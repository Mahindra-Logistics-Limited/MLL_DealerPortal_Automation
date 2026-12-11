import { describe, expect, it } from 'vitest';
import { assertSafeEnvironment, ProductionGuardError } from '../src/core/guard';
import { redact, registerSecret } from '../src/core/logger';

const env = (o: Record<string, string>) => o as NodeJS.ProcessEnv;

describe('production guard', () => {
  it('allows mock on localhost and qa on a qa host', () => {
    expect(() => assertSafeEnvironment(env({ APP_ENV: 'mock', BASE_URL: 'http://localhost:4300' }))).not.toThrow();
    expect(() => assertSafeEnvironment(env({ APP_ENV: 'qa', BASE_URL: 'https://qa.example.com' }))).not.toThrow();
  });

  it.each([
    [{ BASE_URL: 'https://app.example.com' }, 'missing APP_ENV'],
    [{ APP_ENV: 'production', BASE_URL: 'https://qa.example.com' }, 'production env'],
    [{ APP_ENV: 'qa', BASE_URL: 'https://prod.example.com' }, 'prod host'],
    [{ APP_ENV: 'qa', BASE_URL: 'https://www.example.com' }, 'unlabelled host'],
    [{ APP_ENV: 'mock', BASE_URL: 'https://qa.example.com' }, 'mock on remote host'],
    [{ APP_ENV: 'qa', BASE_URL: 'https://qa.example.com', BLOCKED_HOSTS: 'qa.example.com' }, 'blocked host'],
    [{ APP_ENV: 'qa', BASE_URL: 'not a url' }, 'bad url'],
  ] as [Record<string, string>, string][])('refuses %j (%s)', (e, _why) => {
    expect(() => assertSafeEnvironment(env(e))).toThrow(ProductionGuardError);
  });
});

describe('secret redaction', () => {
  it('masks registered secrets in text', () => {
    registerSecret('s3cret-value');
    expect(redact('login with s3cret-value failed')).toBe('login with *** failed');
  });
});
