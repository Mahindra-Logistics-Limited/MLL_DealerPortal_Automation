import type { Browser, BrowserContext, Page, TestInfo } from '@playwright/test';
import { getCredentials, getPortalUrls, type Suite } from '../config/env';
import { DashboardPage } from '../pages/DashboardPage';
import { HeaderPage } from '../pages/HeaderPage';
import { LoginPage } from '../pages/LoginPage';
import type { RoleNavigation, SessionRole } from '../pages/types/dealer.types';
import { Diagnostics } from '../utilities/diagnostics';
import { dismissCookieBanner } from '../utilities/ui';
import type { ScenarioLogger } from '../utilities/logger';

export interface RoleSession {
  role: SessionRole;
  /** Login name; shown in the portal header, used to find the user menu. */
  username: string;
  context: BrowserContext;
  page: Page;
  diagnostics: Diagnostics;
}

/**
 * One isolated browser context per role (separate cookies and storage), so roles can never share a session.
 * Authentication is implemented once, here, and reused by every suite.
 * Tracing starts only AFTER login so that the typed credentials are not stored in trace files.
 */
export class RoleSessions {
  private readonly sessions = new Map<SessionRole, RoleSession>();

  constructor(
    private readonly browser: Browser,
    private readonly testInfo: TestInfo,
    private readonly log: ScenarioLogger,
    private readonly maximized: boolean,
    private readonly suite: Suite = 'inbound',
  ) {
    log.onFail((role, message) => this.failShot(role, message));
  }

  private shots = 0;
  private lastShot?: { role: string; at: number; att: { name: string } ; messages: string[] };

  /**
   * Screenshot of the page where a check failed, attached as "fail-screenshot | <role> | <failure>" and shown in the
   * reports under that failure. Failures logged within 3 s on the same page share one screenshot. At most
   * FAIL_SHOTS_MAX (default 40) per test. Never on the login page (credentials); password fields are always masked.
   */
  private async failShot(role: SessionRole | 'n/a', message: string): Promise<void> {
    if (/log\s*-?in failed/i.test(message)) return;
    const s = (role !== 'n/a' && this.sessions.get(role)) || [...this.sessions.values()].pop();
    if (!s || s.page.isClosed() || /\/login\b/i.test(s.page.url())) return;
    const now = Date.now();
    const last = this.lastShot;
    if (last && last.role === s.role && now - last.at < 3_000) {
      last.messages.push(message);
      last.att.name = `fail-screenshot | ${s.role} | ${last.messages.join(' || ')}`.slice(0, 4000);
      return;
    }
    if (this.shots >= Number(process.env.FAIL_SHOTS_MAX ?? 40)) return;
    const n = ++this.shots;
    const file = this.testInfo.outputPath(`fail-${String(n).padStart(2, '0')}-${s.role}.jpg`);
    const att = { name: `fail-screenshot | ${s.role} | ${message}`.slice(0, 4000), path: file, contentType: 'image/jpeg' };
    this.lastShot = { role: s.role, at: now, att, messages: [message] };
    const ok = await s.page
      .screenshot({ path: file, fullPage: true, type: 'jpeg', quality: 60, timeout: 15_000, mask: [s.page.locator('input[type="password"]')] })
      .then(() => true, () => false);
    if (ok) this.testInfo.attachments.push(att);
  }

  get(role: SessionRole): RoleSession {
    const session = this.sessions.get(role);
    if (!session) throw new Error(`No open session for role "${role}". Is its login step in the sequence?`);
    return session;
  }

  hasOpenSessions(): boolean {
    return this.sessions.size > 0;
  }

  has(role: SessionRole): boolean {
    return this.sessions.has(role);
  }

  async open(role: SessionRole, navigation: RoleNavigation): Promise<RoleSession> {
    if (this.sessions.has(role)) return this.get(role);
    this.log.info(role, `${role} login started`);

    const urls = getPortalUrls();
    const creds = getCredentials(role, this.suite);
    const context = await this.browser.newContext({
      viewport: this.maximized ? null : { width: Number(process.env.VIEWPORT_WIDTH ?? 1920), height: Number(process.env.VIEWPORT_HEIGHT ?? 1080) },
    });
    const page = await context.newPage();
    // MLL / Outbound: whenever an action finds the portal's loader (div.overlay) on screen, wait for it to disappear first
    // instead of clicking into it or failing because the data is not rendered yet. Inbound is left exactly as it was.
    if (this.suite !== 'inbound') {
      const loader = page.locator('div.overlay').first();
      await page.addLocatorHandler(loader, async () => {
        await loader.waitFor({ state: 'hidden', timeout: 60_000 }).catch(() => undefined);
      });
    }
    const diagnostics = new Diagnostics(role);
    diagnostics.watch(page);
    const session: RoleSession = { role, username: creds.username, context, page, diagnostics };
    this.sessions.set(role, session);

    const login = new LoginPage(page);
    try {
      await login.open(urls.loginUrl);
      await login.login(creds);
      const markerChecked = await new DashboardPage(page).assertLoggedIn(navigation.postLoginMarker, urls.baseUrl, navigation.landingUrl);
      await dismissCookieBanner(page);
      if (!markerChecked) this.log.warn(role, `${role} post-login menu marker is not configured; login accepted on URL and page load only`);
    } catch (e) {
      // Accept the cookie bar even when the login check fails, so the evidence and the logout are not blocked by it.
      await dismissCookieBanner(page, false).catch(() => undefined);
      await this.collectEvidence(session, login);
      await this.closeContext(session);
      this.sessions.delete(role);
      this.log.fail(role, `${role} login failed: ${(e as Error).message.split('\n')[0]}`);
      throw e;
    }

    if ((process.env.TRACE_MODE ?? 'retain-on-failure') !== 'off') {
      await context.tracing.start({ screenshots: true, snapshots: true });
    }
    this.log.pass(role, `${role} login successful`);
    return session;
  }

  /**
   * Ends one role's session: keeps evidence if needed, logs out through the user menu (top-right username -> Logout),
   * then closes the browser context. The context is always closed, even when logout fails.
   * A logout failure fails the test unless the test had already failed (then it is only logged, so the original
   * failure stays visible).
   */
  async close(role: SessionRole, failed = false): Promise<void> {
    const session = this.sessions.get(role);
    if (!session) return;
    await this.collectEvidence(session, undefined, failed);
    let logoutError: Error | undefined;
    try {
      await new HeaderPage(session.page).logout(session.username);
      this.log.pass(role, `${role} logged out`);
    } catch (e) {
      logoutError = e as Error;
      this.log.fail(role, `${role} logout failed: ${logoutError.message.split('\n')[0]}`);
      await session.page
        .screenshot({ path: this.testInfo.outputPath(`logout-failure-${role}.png`), fullPage: true })
        .then(() => this.testInfo.attach(`logout-failure-${role}`, { path: this.testInfo.outputPath(`logout-failure-${role}.png`), contentType: 'image/png' }))
        .catch(() => undefined);
    }
    await this.closeContext(session);
    this.sessions.delete(role);
    this.log.info(role, `${role} session closed`);
    if (logoutError && !failed) throw new Error(`Logout failed for ${role}: ${logoutError.message}`);
  }

  async closeAll(failed: boolean): Promise<void> {
    let firstError: Error | undefined;
    for (const role of [...this.sessions.keys()]) {
      try {
        await this.close(role, failed);
      } catch (e) {
        firstError ??= e as Error;
      }
    }
    if (firstError) throw firstError;
  }

  private async closeContext(session: RoleSession): Promise<void> {
    await session.context.close().catch(() => undefined);
  }

  private async collectEvidence(session: RoleSession, login?: LoginPage, failed = true): Promise<void> {
    const { role, page, context, diagnostics } = session;
    const mode = process.env.TRACE_MODE ?? 'retain-on-failure';
    const keepTrace = mode === 'on' || (mode !== 'off' && failed);

    if (failed) {
      const shot = this.testInfo.outputPath(`screenshot-${role}.png`);
      // On the login page the credential fields are blacked out.
      const mask = login ? [login.username, login.password] : [];
      await page.screenshot({ path: shot, fullPage: true, mask }).then(() => this.testInfo.attach(`screenshot-${role}`, { path: shot, contentType: 'image/png' })).catch(() => undefined);
      const title = await page.title().catch(() => '');
      await this.testInfo.attach(`browser-diagnostics-${role}`, { body: diagnostics.toText(page.url(), title), contentType: 'text/plain' });
    }
    if (mode === 'off' || !context.tracing) return;
    if (login) return; // login failed before tracing started
    if (keepTrace) {
      const tracePath = this.testInfo.outputPath(`trace-${role}.zip`);
      await context.tracing.stop({ path: tracePath }).then(() => this.testInfo.attach(`trace-${role}`, { path: tracePath, contentType: 'application/zip' })).catch(() => undefined);
    } else {
      await context.tracing.stop().catch(() => undefined);
    }
  }
}
