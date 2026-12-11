import * as dotenv from 'dotenv';
import { assertSafeEnvironment } from '../src/core/guard';
import { registerSecret } from '../src/core/logger';
import type { AssignRole, Role, SessionRole } from '../pages/types/dealer.types';

dotenv.config(); // reads .env (Dealer Portal settings); real environment variables / CI secrets take precedence

export type Suite = 'inbound' | 'outbound' | 'mll';

// Each company has its own logins. Inbound keeps the original names; the others are prefixed with the company.
const VARIABLES: Record<Suite, Record<Role, { user: string; pass: string }>> = {
  inbound: {
    customer: { user: 'CUSTOMER_USERNAME', pass: 'CUSTOMER_PASSWORD' },
    operationsManager: { user: 'OPERATIONS_MANAGER_USERNAME', pass: 'OPERATIONS_MANAGER_PASSWORD' },
  },
  outbound: {
    customer: { user: 'OUTBOUND_CUSTOMER_USERNAME', pass: 'OUTBOUND_CUSTOMER_PASSWORD' },
    operationsManager: { user: 'OUTBOUND_OPERATIONS_MANAGER_USERNAME', pass: 'OUTBOUND_OPERATIONS_MANAGER_PASSWORD' },
  },
  mll: {
    customer: { user: 'MLL_CUSTOMER_USERNAME', pass: 'MLL_CUSTOMER_PASSWORD' },
    operationsManager: { user: 'MLL_OPERATIONS_MANAGER_USERNAME', pass: 'MLL_OPERATIONS_MANAGER_PASSWORD' },
  },
};

// Logins that only perform Assign Driver & BA. Inbound/MLL: Operations; Outbound: Dealer. (Operations Manager logins above are reused.)
const ASSIGN_VARIABLES: Record<Suite, Partial<Record<AssignRole, { user: string; pass: string }>>> = {
  inbound: { operations: { user: 'OPERATIONS_INBOUND_USERNAME', pass: 'OPERATIONS_INBOUND_PASSWORD' } },
  mll: { operations: { user: 'MLL_OPERATIONS_USERNAME', pass: 'MLL_OPERATIONS_PASSWORD' } },
  outbound: { dealer: { user: 'DEALER_OUTBOUND_USERNAME', pass: 'DEALER_OUTBOUND_PASSWORD' } },
};

// I2679 SOW: the BA (Business Associate) login. One BA login for the SOW tests, whatever the company.
// ba2 = a second BA, used only to check that a BA never sees another BA's SOWs.
const SOW_VARIABLES: Record<string, { user: string; pass: string }> = {
  ba: { user: 'SOW_BA_USERNAME', pass: 'SOW_BA_PASSWORD' },
  ba2: { user: 'SOW_BA2_USERNAME', pass: 'SOW_BA2_PASSWORD' },
  // SOW menu access (ticket "SOW Menu Access Issue"): Admin and IT OPS per company.
  adminOB: { user: 'SOW_ACCESS_ADMIN_OB_USERNAME', pass: 'SOW_ACCESS_ADMIN_OB_PASSWORD' },
  adminMLL: { user: 'SOW_ACCESS_ADMIN_MLL_USERNAME', pass: 'SOW_ACCESS_ADMIN_MLL_PASSWORD' },
  itopsOB: { user: 'SOW_ACCESS_ITOPS_OB_USERNAME', pass: 'SOW_ACCESS_ITOPS_OB_PASSWORD' },
  itopsMLL: { user: 'SOW_ACCESS_ITOPS_MLL_USERNAME', pass: 'SOW_ACCESS_ITOPS_MLL_PASSWORD' },
  itopsIB: { user: 'SOW_ACCESS_ITOPS_IB_USERNAME', pass: 'SOW_ACCESS_ITOPS_IB_PASSWORD' },
};

export interface Credentials {
  username: string;
  password: string;
}

function required(name: string): string {
  const value = process.env[name];
  if (!value || /^(your-|changeme|placeholder)/i.test(value)) {
    throw new Error(`Environment variable ${name} is not set (see .env.example; in CI use the secret store)`);
  }
  return value;
}

/** Credentials of one role, read when needed so suites that never log in (placeholders) do not require them. */
export function getCredentials(role: SessionRole, suite: Suite = 'inbound'): Credentials {
  const names =
    (VARIABLES[suite] as Partial<Record<SessionRole, { user: string; pass: string }>>)[role] ??
    ASSIGN_VARIABLES[suite][role as AssignRole] ??
    SOW_VARIABLES[role];
  if (!names) throw new Error(`The ${suite} suite has no login for role "${role}"`);
  const creds = { username: required(names.user), password: required(names.pass) };
  registerSecret(creds.password);
  registerSecret(creds.username);
  return creds;
}

/** Same shape as the example in the requirements; values are read lazily so nothing is read at import time. */
export const users: Record<Role, Credentials> = {
  get customer() {
    return getCredentials('customer');
  },
  get operationsManager() {
    return getCredentials('operationsManager');
  },
};

export interface PortalUrls {
  baseUrl: string;
  loginUrl: string;
}

function assertNonProduction(url: string): void {
  assertSafeEnvironment({
    APP_ENV: process.env.APP_ENV || 'qa',
    BASE_URL: url,
    BLOCKED_HOSTS: process.env.BLOCKED_HOSTS,
  } as NodeJS.ProcessEnv);
}

/** LOGIN_URL only (used by the credential-free smoke test). Refuses non-QA looking hosts. */
export function getLoginUrl(): string {
  const loginUrl = required('LOGIN_URL');
  assertNonProduction(loginUrl);
  return loginUrl;
}

/** Validates URLs and refuses anything that does not look like a non-production environment. */
export function getPortalUrls(): PortalUrls {
  const baseUrl = required('BASE_URL').replace(/\/+$/, '');
  assertNonProduction(baseUrl);
  return { baseUrl, loginUrl: getLoginUrl() };
}

/** Name of the variable a role needs, for error messages and documentation. */
export function credentialVariables(role: Role, suite: Suite = 'inbound'): { user: string; pass: string } {
  return VARIABLES[suite][role];
}
