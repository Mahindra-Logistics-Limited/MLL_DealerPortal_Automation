import { expect, test } from '@playwright/test';
import { getLoginUrl } from '../../config/env';
import { LoginPage } from '../../pages/LoginPage';

/**
 * Needs only LOGIN_URL, no credentials. Proves the SSO login page is reachable and still has the controls
 * the common LoginPage depends on. If the login screen changes, this fails first and points at LoginPage.ts.
 */
test('Smoke - Dealer Portal SSO login page exposes the controls used by LoginPage', async ({ page }) => {
  const login = new LoginPage(page);
  await login.open(getLoginUrl());

  await expect(login.username).toBeEditable();
  await expect(login.password).toBeEditable();
  await expect(login.submit).toBeEnabled();
  await expect(login.submit).toHaveText(/login/i);
  // OTP prompts exist in the page but must be hidden for a normal login.
  await expect(login.loginOtp).toBeHidden();
  await expect(login.sessionOtp).toBeHidden();
});
