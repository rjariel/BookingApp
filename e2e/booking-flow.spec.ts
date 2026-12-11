/**
 * Full booking flow — login → book → add-ons → deduct → pay.
 *
 * Prerequisites (must exist in the DB before running):
 *   • At least one active Package
 *   • At least one active PaymentMode
 *
 * Client data is always created inline ("new client") so the test is
 * deterministic regardless of prior DB state.
 *
 * Note on double-booking: saving refuses any time that overlaps a live
 * (pending or confirmed) booking, so tests tap the first open time in the
 * form's grid instead of typing a fixed time.
 *
 * Run locally:
 *   TEST_ADMIN_EMAIL=admin@example.com TEST_ADMIN_PASSWORD=secret npx playwright test
 */
import { expect, type Page, test } from '@playwright/test';

// ── helpers ──────────────────────────────────────────────────────────

/** ISO date string offset N days from today, in YYYY-MM-DD format. */
function dateOffset(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().split('T')[0] as string;
}

/** Picks the first package card (packages are radio cards, not a select). */
async function pickFirstPackage(page: Page) {
  const cards = page.locator('label:has(input[name="packageId"])');
  expect(await cards.count()).toBeGreaterThan(0);
  await cards.first().click();
}

/** Picks a "YYYY-MM-DD" day on the month calendar, paging months as needed. */
async function pickDate(page: Page, iso: string) {
  const label = new Intl.DateTimeFormat('en-PH', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${iso}T00:00:00Z`));
  const day = page.locator(`button[aria-label^="${label}"]`);
  // The calendar opens on the current month; page toward the target.
  const forward = iso.slice(0, 7) > new Date().toISOString().slice(0, 7);
  for (let i = 0; i < 24 && !(await day.isVisible()); i++) {
    await page.getByRole('button', { name: forward ? 'Next month' : 'Previous month' }).click();
  }
  await day.click();
}

/** Taps the first open start time in the form's grid; returns its "HH:MM". */
async function pickOpenTime(page: Page): Promise<string> {
  const open = page.locator('button[aria-pressed]').filter({ hasText: /\d:\d\d\s?[AP]M/ });
  await expect(open.first()).toBeVisible({ timeout: 10_000 });
  await open.first().click();
  return page.locator('input[type="time"]').inputValue();
}

/** Taps the first payment method (one-tap buttons, not a select). */
async function pickFirstPaymentMode(page: Page) {
  const modes = page.locator('label:has(input[name="paymentModeId"])');
  if ((await modes.count()) > 0) await modes.first().click();
}

/** Unique-enough client name for each test run. */
function uniqueClient() {
  return `E2E Client ${Date.now()}`;
}

// ── tests ─────────────────────────────────────────────────────────────

test.describe('Booking flow', () => {
  test('creates a booking with a new client and records payment', async ({ page }) => {
    // ── Step 1: navigate to new booking form ───────────────────────
    await page.goto('/admin/bookings/new');
    await expect(page.getByRole('heading', { name: 'New Booking' })).toBeVisible();

    // ── Step 2: create a new client inline ─────────────────────────
    const createNewBtn = page.getByRole('button', { name: '+ Create new client instead' });
    if (await createNewBtn.isVisible()) {
      await createNewBtn.click();
    }

    const clientName = uniqueClient();
    await page.getByLabel('Name *').fill(clientName);
    await page.getByLabel('Email *').fill('e2e-client@example.test');
    await page.getByLabel('Phone').fill('+63 900 000 0001');

    // ── Step 3: select first available package ──────────────────────
    await pickFirstPackage(page);

    // ── Step 4: set date (tomorrow) and time ───────────────────────
    await pickDate(page, dateOffset(1));
    await pickOpenTime(page);

    // ── Step 5: select first add-on if the package has any ─────────
    // Skip the Walk-in box in the Client section; it is also a checkbox.
    const firstAddonCheckbox = page.locator('input[type="checkbox"]:not([name="walkIn"])').first();
    const hasAddons = await firstAddonCheckbox.isVisible();
    if (hasAddons) {
      await firstAddonCheckbox.check();
    }

    // ── Step 6: set initial payment ────────────────────────────────
    // Keep amounts below any package price: paying more than the total
    // opens the overpayment confirmation instead of submitting.
    await page.locator('input[name="amountPaid"]').fill('10');

    await pickFirstPaymentMode(page);

    // ── Step 7: submit ─────────────────────────────────────────────
    await page.getByRole('button', { name: 'Create booking' }).click();

    // Should redirect to /admin/bookings/[id]
    await page.waitForURL(/\/admin\/bookings\/[0-9a-f-]{36}/, { timeout: 15_000 });

    // ── Step 8: verify booking detail page ─────────────────────────
    await expect(page.getByRole('heading', { level: 1 })).toContainText(clientName);

    // ── Step 9: record additional payment ──────────────────────────
    await page.getByRole('button', { name: 'Record deposit payment' }).click();

    // The inline payment form expands — fill in cumulative total paid
    const amountPaidInput = page.locator('input[name="amountPaid"]');
    await expect(amountPaidInput).toBeVisible({ timeout: 5_000 });
    await amountPaidInput.fill('20');

    // "Save" exact match avoids collision with "Save notes" button
    await page.getByRole('button', { name: 'Save', exact: true }).click();

    // Form collapses on success — "Record deposit payment" button returns
    await expect(page.getByRole('button', { name: 'Record deposit payment' })).toBeVisible({
      timeout: 10_000,
    });
  });

  test('confirms a booking via status transition', async ({ page }) => {
    // ── Create a booking first ─────────────────────────────────────
    await page.goto('/admin/bookings/new');
    await expect(page.getByRole('heading', { name: 'New Booking' })).toBeVisible();

    const createNewBtn = page.getByRole('button', { name: '+ Create new client instead' });
    if (await createNewBtn.isVisible()) {
      await createNewBtn.click();
    }

    await page.getByLabel('Name *').fill(uniqueClient());
    await page.getByLabel('Email *').fill('e2e-client@example.test');
    await pickFirstPackage(page);
    await pickDate(page, dateOffset(3));
    await pickOpenTime(page);
    // A deposit and payment method are required to create a booking.
    await page.locator('input[name="amountPaid"]').fill('10');
    await pickFirstPaymentMode(page);
    await page.getByRole('button', { name: 'Create booking' }).click();

    await page.waitForURL(/\/admin\/bookings\/[0-9a-f-]{36}/, { timeout: 15_000 });

    // ── Confirm the booking ────────────────────────────────────────
    await expect(page.getByText('Pending')).toBeVisible();
    await page.getByRole('button', { name: 'Confirm' }).click();

    // Status badge updates to "Confirmed"
    await expect(page.getByText('Confirmed')).toBeVisible({ timeout: 10_000 });

    // Confirm button should be gone; Cancel should still be present
    await expect(page.getByRole('button', { name: 'Confirm' })).not.toBeVisible();
  });

  test('a booking entered after its session defaults "Date paid" to the session day', async ({
    page,
  }) => {
    await page.goto('/admin/bookings/new');
    await expect(page.getByRole('heading', { name: 'New Booking' })).toBeVisible();

    const createNewBtn = page.getByRole('button', { name: '+ Create new client instead' });
    if (await createNewBtn.isVisible()) {
      await createNewBtn.click();
    }

    const yesterday = dateOffset(-1);
    await page.getByLabel('Name *').fill(uniqueClient());
    await page.getByLabel('Email *').fill('e2e-client@example.test');
    await pickFirstPackage(page);
    await pickDate(page, yesterday);
    await pickOpenTime(page);

    // Late entry: "Date paid" follows the past session date and says so.
    const paidOn = page.locator('input[name="paidOn"]');
    await expect(paidOn).toHaveValue(yesterday);
    await expect(
      page.getByText(`Entered late — counts on ${yesterday} in the audit.`),
    ).toBeVisible();

    await page.locator('input[name="amountPaid"]').fill('10');
    await pickFirstPaymentMode(page);
    await page.getByRole('button', { name: 'Create booking' }).click();
    await page.waitForURL(/\/admin\/bookings\/[0-9a-f-]{36}/, { timeout: 15_000 });

    // Recording a further payment on the same past booking also defaults to the session day.
    await page.getByRole('button', { name: 'Record deposit payment' }).click();
    await expect(page.locator('input[name="paidOn"]')).toHaveValue(yesterday);
  });

  test('a booking ticked "Walk-in" is marked as a walk-in', async ({ page }) => {
    await page.goto('/admin/bookings/new');
    await expect(page.getByRole('heading', { name: 'New Booking' })).toBeVisible();

    const createNewBtn = page.getByRole('button', { name: '+ Create new client instead' });
    if (await createNewBtn.isVisible()) {
      await createNewBtn.click();
    }

    const clientName = uniqueClient();
    await page.getByLabel('Name *').fill(clientName);
    await page.getByLabel('Email *').fill('e2e-client@example.test');
    await page.getByRole('checkbox', { name: /Walk-in/ }).check();
    await pickFirstPackage(page);
    await pickDate(page, dateOffset(2));
    await pickOpenTime(page);
    await page.locator('input[name="amountPaid"]').fill('10');
    await pickFirstPaymentMode(page);
    await page.getByRole('button', { name: 'Create booking' }).click();
    await page.waitForURL(/\/admin\/bookings\/[0-9a-f-]{36}/, { timeout: 15_000 });

    // Detail page shows the badge…
    await expect(page.getByRole('heading', { level: 1 })).toContainText(clientName);
    await expect(page.getByText('Walk-in', { exact: true })).toBeVisible();

    // …and so does the bookings list row.
    await page.goto('/admin/bookings');
    const row = page.getByRole('link').filter({ hasText: clientName });
    await expect(row.getByText('Walk-in', { exact: true })).toBeVisible();
  });

  test('refuses a second booking over a booked (pending) time', async ({ page }) => {
    // Fills the new-booking form for a fresh client on `day`; `time` null = first open time.
    async function fillForm(day: string, time: string | null): Promise<string> {
      await page.goto('/admin/bookings/new');
      await expect(page.getByRole('heading', { name: 'New Booking' })).toBeVisible();
      const createNewBtn = page.getByRole('button', { name: '+ Create new client instead' });
      if (await createNewBtn.isVisible()) await createNewBtn.click();
      await page.getByLabel('Name *').fill(uniqueClient());
      await page.getByLabel('Email *').fill('e2e-client@example.test');
      await pickFirstPackage(page);
      await pickDate(page, day);
      let picked = time;
      if (picked === null) picked = await pickOpenTime(page);
      else await page.locator('input[type="time"]').fill(picked);
      await page.locator('input[name="amountPaid"]').fill('10');
      await pickFirstPaymentMode(page);
      return picked;
    }

    const day = dateOffset(4);
    // First booking takes an open time and stays pending.
    const time = await fillForm(day, null);
    await page.getByRole('button', { name: 'Create booking' }).click();
    await page.waitForURL(/\/admin\/bookings\/[0-9a-f-]{36}/, { timeout: 15_000 });

    // Second booking at the same time: warned, then refused on save.
    await fillForm(day, time);
    await expect(page.getByText(/overlaps another booking that day/)).toBeVisible();
    await page.getByRole('button', { name: 'Create booking' }).click();
    await expect(
      page.getByRole('alert').filter({ hasText: 'That time overlaps another booking' }),
    ).toBeVisible({ timeout: 15_000 });
    await expect(page).toHaveURL(/\/admin\/bookings\/new/);
  });

  test('navigates from bookings list to new booking and back', async ({ page }) => {
    await page.goto('/admin/bookings');
    await expect(page.getByRole('heading', { name: 'Bookings' })).toBeVisible();

    await page.getByRole('link', { name: /new booking/i }).click();
    await expect(page).toHaveURL(/\/admin\/bookings\/new/);
    await expect(page.getByRole('heading', { name: 'New Booking' })).toBeVisible();

    await page.getByRole('link', { name: 'Bookings' }).first().click();
    await expect(page).toHaveURL(/\/admin\/bookings$/);
  });
});
