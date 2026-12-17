/**
 * Correcting how recorded payments were made, payment by payment: a booking
 * paid in parts (a cash deposit, then a GCash balance) can have one part's
 * method fixed without touching the others. Pure helpers only; the DB work is
 * in `src/lib/booking-payment-edits.ts`.
 */

import type { CashEditValues } from '@/lib/cash-edits';

export type MethodPayment = {
  id: string;
  bucket: 'package' | 'addons';
  /** The day it was paid ("YYYY-MM-DD", PH). */
  date: string;
  amount: number;
  modeId: string | null;
};

/**
 * Carried in a booking payment request's old and new values (like `paidOn`):
 * the chosen payments as JSON, with the method before / after. Its presence
 * marks the request as a method change of those payments only.
 */
export const PAYMENT_METHODS_KEY = 'paymentMethods';

export function encodeMethodPayments(payments: MethodPayment[]): string {
  return JSON.stringify(payments);
}

/** The payments in a request's values, or null when it isn't a method change. */
export function methodPayments(values: CashEditValues): MethodPayment[] | null {
  const raw = values[PAYMENT_METHODS_KEY];
  return raw ? (JSON.parse(raw) as MethodPayment[]) : null;
}

/** Why these payments can't be switched to `modeId`, or null when they can. */
export function methodChangeError(chosen: MethodPayment[], modeId: string): string | null {
  if (chosen.length === 0) return 'Pick at least one payment to change.';
  if (chosen.some((p) => p.modeId === modeId)) {
    return 'One of those payments already has that method. Pick only the ones that are wrong.';
  }
  // A correction (negative row) only makes sense together with what it corrects.
  const net = chosen.reduce((sum, p) => sum + Math.round(p.amount * 100), 0);
  if (net <= 0) return 'Pick the payment itself too, not only its correction.';
  return null;
}

/**
 * The method shown for a bucket once its payments are `after`: it stays while
 * any payment still has it, otherwise it becomes the new one.
 */
export function bucketModeAfter(
  after: Pick<MethodPayment, 'modeId'>[],
  current: string | null,
  modeId: string,
): string {
  return current !== null && after.some((p) => p.modeId === current) ? current : modeId;
}

/** Changing only the method of a bucket paid in several payments: which one is meant? */
export const PICK_PAYMENTS_ERROR =
  'This was paid in more than one payment. Use “Change payment method” under Payment history to pick which ones to change.';

/** True when saving would switch the method of a paid amount and nothing else. */
export function isMethodOnlyEdit(
  before: { amount: number; modeId: string | null },
  next: { amount: number; modeId: string | null },
): boolean {
  const from = Math.round(before.amount * 100);
  return from > 0 && from === Math.round(next.amount * 100) && before.modeId !== next.modeId;
}

/**
 * How money was paid, from its ledger rows: one method's name, or each method
 * with its amount when it was split (e.g. "GCash ₱150.00 · Cash ₱100.00").
 * A payment with no method recorded counts as Cash, as in the audit.
 */
export function paidByLabel(payments: { mode: string | null; amount: number }[]): string | null {
  const byMode = new Map<string, number>();
  for (const p of payments) {
    const mode = p.mode ?? 'Cash';
    byMode.set(mode, (byMode.get(mode) ?? 0) + p.amount);
  }
  const parts = [...byMode].filter(([, amount]) => amount >= 0.01);
  if (parts.length <= 1) return parts[0]?.[0] ?? null;
  return parts
    .map(
      ([mode, amount]) =>
        `${mode} ₱${amount.toLocaleString('en-PH', { minimumFractionDigits: 2 })}`,
    )
    .join(' · ');
}
