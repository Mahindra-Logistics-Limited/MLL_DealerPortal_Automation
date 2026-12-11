import { inboundConfig } from '../../config/inbound.config';
import { expect, test } from '../../fixtures/auth.fixture';

/**
 * FRAMEWORK SELF-TEST (stand-in portal only): every role logs in, then logs out through the
 * top-right username menu, in its own browser context. Says nothing about the real portal header.
 */
test.use({ scenarioConfig: inboundConfig });

for (const role of ['customer', 'operationsManager'] as const) {
  test(`STAND-IN logout - ${role} logs in and logs out via the user menu`, async ({ scenario }) => {
    const session = await scenario.roles.open(role, { menuPath: ['Indent List'], postLoginMarker: 'Indent' });
    await expect(session.page).not.toHaveURL(/\/sso\/login/);
    await scenario.roles.close(role); // logs out and fails if the browser does not return to the SSO login page
    expect(scenario.roles.has(role)).toBe(false);
  });
}
