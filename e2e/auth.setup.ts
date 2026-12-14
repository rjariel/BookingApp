/**
 * Auth setup — runs once before all feature tests.
 * Logs in as the test admin and saves the session cookie to
 * e2e/.auth/user.json so every downstream test skips the login page.
 *
 * Required env vars (add to .env.local or CI secrets):
 *   TEST_ADMIN_EMAIL    — email or username of a seeded admin/staff account
 *   TEST_ADMIN_PASSWORD — that account's password
 */

import path from 'node:path';
import { expect, test as setup } from '@playwright/test';

const AUTH_FILE = path.join(__dirname, '.auth/user.json');

setup('authenticate as admin', async ({ page }) => {
  const email = process.env.TEST_ADMIN_EMAIL;
  const password = process.env.TEST_ADMIN_PASSWORD;

  if (!email || !password) {
    throw new Error(
      'TEST_ADMIN_EMAIL and TEST_ADMIN_PASSWORD must be set.\n' +
        'Add them to .env.local or your CI secrets.',
    );
  }

  // Signed out, /admin shows the staff login in place.
  await page.goto('/admin');
  await expect(page.getByLabel('Email or username')).toBeVisible();

  await page.getByLabel('Email or username').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();

  // Signed in, the same URL shows the dashboard.
  await expect(page.getByRole('button', { name: 'Sign out' }).first()).toBeVisible({
    timeout: 15_000,
  });
  await expect(page).toHaveURL(/\/admin$/);

  await page.context().storageState({ path: AUTH_FILE });
});
