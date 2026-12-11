import * as dotenv from 'dotenv';

dotenv.config({ path: '.env.demo' }); // the demo/mock framework keeps its settings apart from the Dealer Portal .env
import { assertSafeEnvironment } from '../core/guard';
import { registerSecret } from '../core/logger';

export interface AppEnv {
  appEnv: string;
  baseUrl: string;
  username: string;
  password: string;
}

/**
 * Single place that reads the application URL and credentials (from .env or CI secrets).
 * Refuses production. Never log the returned object.
 */
export function getAppEnv(env: NodeJS.ProcessEnv = process.env): AppEnv {
  assertSafeEnvironment(env);
  const missing = ['BASE_URL', 'APP_USERNAME', 'APP_PASSWORD'].filter((k) => !env[k]);
  if (missing.length) throw new Error(`Missing environment variable(s): ${missing.join(', ')} (see .env.example)`);
  registerSecret(env.APP_PASSWORD);
  registerSecret(env.APP_USERNAME);
  return {
    appEnv: env.APP_ENV!.toLowerCase(),
    baseUrl: env.BASE_URL!.replace(/\/+$/, ''),
    username: env.APP_USERNAME!,
    password: env.APP_PASSWORD!,
  };
}
