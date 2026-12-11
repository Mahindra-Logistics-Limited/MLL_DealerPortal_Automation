/**
 * Framework self-test: starts the stand-in Dealer Portal (mock-app/dealer-portal.ts) with throw-away dummy
 * credentials, runs tests/standin against it and stops it. Does not touch your .env or the real portal.
 *
 *   npm run test:standin             (extra Playwright arguments are passed through, e.g. --headed)
 */
import { spawn } from 'node:child_process';
import * as path from 'node:path';

const root = path.resolve(__dirname, '..');
const port = process.env.STANDIN_PORT ?? '4400';
const env: NodeJS.ProcessEnv = {
  ...process.env,
  STANDIN_PORT: port,
  BASE_URL: `http://localhost:${port}`,
  LOGIN_URL: `http://localhost:${port}/sso/login`,
  CUSTOMER_USERNAME: 'standin-customer',
  CUSTOMER_PASSWORD: 'standin-pass-c1',
  OPERATIONS_MANAGER_USERNAME: 'standin-opsmgr',
  OPERATIONS_MANAGER_PASSWORD: 'standin-pass-m3',
  APP_ENV: 'qa',
};

async function main(): Promise<number> {
  const server = spawn(process.execPath, [path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs'), path.join(root, 'mock-app', 'dealer-portal.ts')], { cwd: root, env, stdio: 'ignore' });
  try {
    for (let i = 0; ; i++) {
      try {
        if ((await fetch(`http://localhost:${port}/sso/login`)).ok) break;
      } catch {
        /* not up yet */
      }
      if (i > 40) throw new Error('stand-in portal did not start');
      await new Promise((r) => setTimeout(r, 250));
    }
    const cli = path.join(root, 'node_modules', '@playwright', 'test', 'cli.js');
    const args = [cli, 'test', '--config=playwright.dealer.config.ts', 'tests/standin', ...process.argv.slice(2)];
    return await new Promise<number>((resolve) => spawn(process.execPath, args, { cwd: root, env, stdio: 'inherit' }).on('close', (c) => resolve(c ?? 1)));
  } finally {
    server.kill();
  }
}

main().then((code) => process.exit(code));
