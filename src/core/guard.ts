/** Refuses to run against production. There is deliberately no override flag. */
const SAFE_ENVS = ['mock', 'dev', 'qa', 'staging', 'uat', 'test'];

export class ProductionGuardError extends Error {}

export function assertSafeEnvironment(env: NodeJS.ProcessEnv = process.env): void {
  const appEnv = (env.APP_ENV ?? '').trim().toLowerCase();
  if (!appEnv) throw new ProductionGuardError(`APP_ENV is not set. Set it to one of: ${SAFE_ENVS.join(', ')}`);
  if (!SAFE_ENVS.includes(appEnv)) {
    throw new ProductionGuardError(
      `APP_ENV="${appEnv}" is not an allowed test environment (${SAFE_ENVS.join(', ')}). Production is never allowed.`,
    );
  }

  let host: string;
  try {
    host = new URL(env.BASE_URL ?? '').hostname;
  } catch {
    throw new ProductionGuardError('BASE_URL is missing or not a valid URL');
  }

  const blocked = (env.BLOCKED_HOSTS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (blocked.some((b) => host === b || host.endsWith(b.replace(/^\*/, '')))) {
    throw new ProductionGuardError(`Host ${host} is listed in BLOCKED_HOSTS`);
  }

  const isLocal = host === 'localhost' || host === '127.0.0.1';
  if (appEnv === 'mock' && !isLocal) {
    throw new ProductionGuardError('APP_ENV=mock may only be used with a localhost BASE_URL');
  }
  if (!isLocal && /(^|[.-])prod(uction)?([.-]|$)/i.test(host)) {
    throw new ProductionGuardError(`Host ${host} looks like production`);
  }
  if (!isLocal && !/(dev|qa|test|stag|uat|sandbox)/i.test(host)) {
    throw new ProductionGuardError(
      `Host ${host} does not look like a non-production host (expected dev/qa/test/stag/uat/sandbox in the name).`,
    );
  }
}
