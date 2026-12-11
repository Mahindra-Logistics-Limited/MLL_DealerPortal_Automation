import * as dotenv from 'dotenv';
import { registerSecret } from '../src/core/logger';
import type { Suite } from './env';

dotenv.config(); // .env; real environment variables / CI secrets take precedence

/**
 * LF QA (LogiFreight) application, used to cross-check a trip after the indent was created in the Dealer Portal.
 * Login: SSO page -> Login -> OTP -> Verify OTP -> company dropdown -> Global Search (trip number) -> Enter.
 * The username, password and OTP are SECRETS: they come from .env (LFQA_USERNAME, LFQA_PASSWORD, LFQA_OTP), never from this file.
 */
export const LFQA_LOGIN_URL = process.env.LFQA_LOGIN_URL ?? 'https://login.mllqa.com/sso/login?client_id=logifreight';

/** The company to pick in the company dropdown after login, by the company the indent was created in. */
export const LFQA_COMPANY: Record<Suite, string> = {
  inbound: 'V SREE NAVEEN KUMAR - MLL M&M INBOUND - INBOUND',
  outbound: 'SREE NAVEEN - MLL M&M OUTBOUND - OUTBOUND',
  mll: 'NAVEEN - MAHINDRA LOGISTICS LTD - MLL', // the company that is selected by default after login
};

export interface LfQaCredentials {
  username: string;
  password: string;
  otp: string;
}

function need(name: string): string {
  const v = process.env[name];
  if (!v || /^(your-|changeme|placeholder)/i.test(v)) {
    throw new Error(`${name} is not set. Add it to .env (see .env.example); it is read from the environment and never stored in source code.`);
  }
  return v;
}

export function getLfQaCredentials(): LfQaCredentials {
  // A password with "#" is cut off by .env unless it is quoted. LFQA_PASSWORD_B64 (the password encoded as base64, which has no
  // special characters) avoids the problem completely and takes precedence when it is set.
  const b64 = process.env.LFQA_PASSWORD_B64;
  const password = b64 && !/^(your-|changeme|placeholder)/i.test(b64) ? Buffer.from(b64.trim(), 'base64').toString('utf8') : need('LFQA_PASSWORD');
  const creds = { username: need('LFQA_USERNAME'), password, otp: need('LFQA_OTP') };
  registerSecret(creds.password); // masked in every log line
  registerSecret(creds.otp);
  return creds;
}
