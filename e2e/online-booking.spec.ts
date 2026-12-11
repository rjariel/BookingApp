/**
 * Online booking (`/book`) → mode of payment → staff dashboard.
 *
 * A client books online and picks how they'll pay; the booking then shows up
 * under "Waiting for approval" on the dashboard with that mode of payment, and
 * the booking page shows it too.
 *
 * Needs online booking switched on, an active package with studio time and an
 * active "Cash" payment mode. Skips when online booking is off.
 */
import { expect, test } from '@playwright/test';

test.describe('Online booking with mode of payment', () => {
  test('client picks Cash; staff see it under Waiting for approval', async ({ page }) => {
    await page.goto('/book');
    const form = page.locator('form:has(input[name="packageChoice"])');
    test.skip(!(await form.isVisible()), 'Online booking is off on this database');

    // 1. Package
    await page.locator('label:has(input[name="packageChoice"])').first().click();

    // 2–3. First open start time (the form skips ahead past full days by itself).
    const openTime = page.locator('label:has(input[name="timeChoice"]:not([disabled]))').first();
    await expect(openTime).toBeVisible({ timeout: 15_000 });
    await openTime.click();

    const name = `E2E Online ${Date.now()}`;
    await form.locator('input[name="name"]').fill(name);
    await form.locator('input[name="phone"]').fill('0917 123 4567');
    await form.locator('input[name="email"]').fill('e2e-online@example.com');

    // Mode of payment is required.
    await page.getByRole('button', { name: 'Send booking request' }).click();
    await expect(form.getByRole('alert')).toHaveText('Choose how you’ll pay.');

    await page.locator('label:has(input[name="paymentModeChoice"])', { hasText: /^Cash$/ }).click();
    await expect(page.getByText('Pay at the studio.')).toBeVisible();
    await page.getByRole('button', { name: 'Send booking request' }).click();

    const done = page.getByRole('status');
    await expect(done).toContainText('Booking request sent', { timeout: 15_000 });
    await expect(done).toContainText('Cash');

    // Staff side: dashboard section, then the booking page.
    await page.goto('/admin');
    const section = page.locator('section[aria-labelledby="waiting-for-approval"]');
    await expect(section.getByRole('heading', { name: /Waiting for approval/ })).toBeVisible();
    const row = section.getByRole('link', { name: new RegExp(name) });
    await expect(row).toContainText('MOP: Cash');
    await expect(row).toContainText('Online');

    await row.click();
    await page.waitForURL(/\/admin\/bookings\/[0-9a-f-]{36}/);
    await expect(page.getByText('Mode of payment')).toBeVisible();
    await expect(page.getByText('chosen online')).toBeVisible();
  });
});
