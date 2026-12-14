/**
 * Staff login at /admin — auth boundary tests.
 * These run WITHOUT a stored session (no storageState dependency).
 */
import { expect, test } from '@playwright/test';

test.use({ storageState: { cookies: [], origins: [] } });

const email = process.env.TEST_ADMIN_EMAIL;
const password = process.env.TEST_ADMIN_PASSWORD;

test('signed out, /admin shows the staff login in place', async ({ page }) => {
  const res = await page.goto('/admin');
  expect(res?.status()).toBe(200);
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByLabel('Email or username')).toBeVisible();
  await expect(page.getByLabel('Password', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Dashboard' })).toHaveCount(0);
  await expect(page).toHaveTitle('Staff sign-in · The Studio');
  expect(res?.headers()['x-robots-tag']).toContain('noindex');
});

test('Show / Hide toggles the password field', async ({ page }) => {
  await page.goto('/admin');
  const field = page.getByLabel('Password', { exact: true });
  await field.fill('secret123');
  await expect(field).toHaveAttribute('type', 'password');
  await page.getByRole('button', { name: 'Show password' }).click();
  await expect(field).toHaveAttribute('type', 'text');
  await expect(field).toHaveValue('secret123');
  await page.getByRole('button', { name: 'Hide password' }).click();
  await expect(field).toHaveAttribute('type', 'password');
});

test('Forgot password? link opens /forgot-password', async ({ page }) => {
  await page.goto('/admin');
  await page.getByRole('link', { name: 'Forgot password?' }).click();
  await expect(page).toHaveURL(/\/forgot-password$/);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByRole('link', { name: '← Back to sign in' })).toBeVisible();
});

test('deeper admin pages redirect to /admin with a callbackUrl', async ({ page }) => {
  await page.goto('/admin/bookings');
  await expect(page).toHaveURL(/\/admin\?callbackUrl=.*%2Fadmin%2Fbookings/);
  await expect(page.getByLabel('Email or username')).toBeVisible();

  test.skip(!email || !password, 'TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD not set');
  await page.getByLabel('Email or username').fill(email as string);
  await page.getByLabel('Password', { exact: true }).fill(password as string);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL(/\/admin\/bookings$/, { timeout: 15_000 });
});

test('/login permanently redirects to /admin, keeping the query string', async ({
  page,
  request,
}) => {
  const res = await request.get('/login?reset=1', { maxRedirects: 0 });
  expect(res.status()).toBe(308);
  expect(res.headers().location).toBe('/admin?reset=1');
  expect(res.headers()['x-robots-tag']).toContain('noindex');

  await page.goto('/login?reset=1');
  await expect(page).toHaveURL(/\/admin\?reset=1$/);
  await expect(page.getByText('Password updated. Sign in with your new password.')).toBeVisible();
});

test('signing in and out stays on /admin', async ({ page }) => {
  test.skip(!email || !password, 'TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD not set');
  await page.goto('/admin');
  await page.getByLabel('Email or username').fill(email as string);
  await page.getByLabel('Password', { exact: true }).fill(password as string);
  await page.getByRole('button', { name: 'Sign in' }).click();
  const signOut = page.getByRole('button', { name: 'Sign out' }).first();
  await expect(signOut).toBeVisible({ timeout: 15_000 });
  await expect(page).toHaveURL(/\/admin$/);

  await signOut.click();
  await expect(page.getByLabel('Email or username')).toBeVisible({ timeout: 15_000 });
  await expect(page).toHaveURL(/\/admin$/);
});

test('shows error on wrong credentials', async ({ page }) => {
  await page.goto('/admin');
  await page.getByLabel('Email or username').fill('nobody@example.com');
  await page.getByLabel('Password', { exact: true }).fill('wrongpassword');
  await page.getByRole('button', { name: 'Sign in' }).click();

  // Use p[role="alert"] to avoid matching Next.js's route announcer div
  // which also has role="alert" but is always empty
  const alert = page.locator('p[role="alert"]');
  await expect(alert).toBeVisible({ timeout: 10_000 });
  await expect(alert).not.toBeEmpty();
});

test('shows error on empty submission', async ({ page }) => {
  await page.goto('/admin');
  await page.getByRole('button', { name: 'Sign in' }).click();

  // HTML5 required validation fires before the server action
  const loginInput = page.getByLabel('Email or username');
  await expect(loginInput).toBeFocused();
});
