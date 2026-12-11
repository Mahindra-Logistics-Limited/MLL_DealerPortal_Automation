/**
 * I2679 - ticket "SOW Menu Access Issue" (2026-12-10).
 *
 * The SOW menu (Dashboard / SOW List / Reports) is shown only to logins mapped to an Outbound company with the ASOB
 * customer, for the roles Operations, Operations Manager, Admin and IT OPS, and to every BA login. When the menu is
 * hidden, the SOW pages must not open by their address either.
 *
 * User (2026-12-10): the SOW menu must show for the Outbound Operations Manager (opmoutbound) and all BA logins. The
 * Admin / IT OPS logins of OB are expected to see it (mapped to Outbound with ASOB); those of MLL and IB must not.
 * Override one expectation with SOW_ACCESS_EXPECT_<KEY>=visible|hidden.
 *
 * Credentials: .env only (config/env.ts). The report shows the User ID, never the password.
 */
import type { SessionRole } from '../pages/types/dealer.types';

export type AccessSuite = 'inbound' | 'outbound' | 'mll';

export interface SowAccessLogin {
  /** Test case id (TC25 ...). */
  tc: string;
  /** Short key, used in SOW_ACCESS_EXPECT_<KEY>. */
  key: string;
  /** Shown in the report. */
  label: string;
  company: 'Outbound' | 'MLL' | 'Inbound';
  roleName: 'Operations Manager' | 'Operations' | 'Admin' | 'IT OPS' | 'BA';
  role: SessionRole;
  /** Which company's login variables a shared role name (operationsManager / operations) is read from. */
  suite: AccessSuite;
  /** Expected: the SOW menu is shown and the SOW pages open. */
  sowVisible: boolean;
  /** Default page of the role, shown in the report when the landing page is not checked. */
  defaultPage?: string;
  /** Page the login lands on after the sign-in (login accepted only there; '<portal>/*' = any portal page). SOW_ACCESS_LANDING_<KEY> overrides it. */
  landingUrl: string;
}

const PORTAL = 'https://dealerportal.mllqa.com';

const expectOf = (key: string, fallback: boolean): boolean => {
  const v = process.env[`SOW_ACCESS_EXPECT_${key}`]?.trim().toLowerCase();
  return v === 'visible' ? true : v === 'hidden' ? false : fallback;
};

const login = (tc: string, key: string, label: string, company: SowAccessLogin['company'], roleName: SowAccessLogin['roleName'], role: SessionRole, suite: AccessSuite, visible: boolean): SowAccessLogin => ({
  tc,
  key,
  label,
  company,
  roleName,
  role,
  suite,
  sowVisible: expectOf(key, visible),
  defaultPage: roleName === 'Operations' ? '/misReports' : undefined,
  // BAs land on the SOW List; Operations Manager / Operations (and, unverified, Admin / IT OPS) on /Indent.
  // Admin / IT OPS land on MIS Reports (QA 2026-12-10, NaveenAdminOB / NaveeAdminMLL); /Indent also accepted.
  landingUrl:
    process.env[`SOW_ACCESS_LANDING_${key}`]?.trim() ||
    (roleName === 'BA'
      ? `${PORTAL}/sow/list`
      : roleName === 'Admin' || roleName === 'IT OPS'
        ? `${PORTAL}/misreports|${PORTAL}/Indent`
        : roleName === 'Operations'
          ? `${PORTAL}/misreports|${PORTAL}/*` // Operations: default page is MIS Reports (user, 2026-12-11); any other portal page is only reported, not failed
          : `${PORTAL}/Indent`),
});

export const sowAccessConfig = {
  ticket: 'I2679',
  /** The SOW group caption in the side menu, and the entries it must hold when shown. */
  group: /^\s*SOW\s*$/i,
  entries: ['Dashboard', 'SOW List', 'Reports'],
  /** The side menu is the left column: elements whose left edge is within this many pixels. */
  sideMenuMaxX: 360,
  /** SOW pages opened by their address, and what proves the page really opened. */
  pages: [
    { name: 'SOW List', path: '/sow/list', kind: 'list' },
    { name: 'SOW Dashboard', path: '/sow/dashboard', kind: 'dashboard' },
    { name: 'SOW Reports', path: '/sow/reports', kind: 'reports' },
  ] as { name: string; path: string; kind: 'list' | 'dashboard' | 'reports' }[],
  /** Logins checked (Inbound / MLL Operations Manager: TC15 / TC16 in I2679_SOW_Access.spec.ts). */
  logins: [
    login('TC25', 'OM_OB', 'Operations Manager - Outbound (opmoutbound)', 'Outbound', 'Operations Manager', 'operationsManager', 'outbound', true),
    login('TC26', 'BA1', 'BA 1', 'Outbound', 'BA', 'ba', 'outbound', true),
    login('TC27', 'BA2', 'BA 2', 'Outbound', 'BA', 'ba2', 'outbound', true),
    login('TC28', 'ADMIN_OB', 'Admin - Outbound', 'Outbound', 'Admin', 'adminOB', 'outbound', true),
    login('TC29', 'ADMIN_MLL', 'Admin - MLL', 'MLL', 'Admin', 'adminMLL', 'mll', false),
    login('TC30', 'ITOPS_OB', 'IT OPS - Outbound', 'Outbound', 'IT OPS', 'itopsOB', 'outbound', true),
    login('TC31', 'ITOPS_MLL', 'IT OPS - MLL', 'MLL', 'IT OPS', 'itopsMLL', 'mll', false),
    login('TC32', 'ITOPS_IB', 'IT OPS - Inbound', 'Inbound', 'IT OPS', 'itopsIB', 'inbound', false),
    login('TC33', 'OPS_IB', 'Operations - Inbound', 'Inbound', 'Operations', 'operations', 'inbound', false),
    login('TC34', 'OPS_MLL', 'Operations - MLL', 'MLL', 'Operations', 'operations', 'mll', false),
  ] as SowAccessLogin[],
};
