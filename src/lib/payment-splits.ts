import { z } from 'zod';

/**
 * Part of a payment made with a different method (e.g. ₱100 cash on top of a
 * GCash transfer). The rest of the amount collected goes to the form's main
 * payment method. Each part becomes its own `booking_payments` row, so the
 * audit's cash and GCash/bank figures stay exact.
 */
export interface PaymentSplit {
  modeId: string;
  amount: number;
}

/** At most this many extra methods per payment. */
export const MAX_SPLITS = 4;

const splitsSchema = z
  .array(
    z.object({
      modeId: z.string().uuid('Choose a method for each split.'),
      amount: z.coerce
        .number()
        .positive('Each split needs an amount above ₱0.')
        .max(1_000_000, 'Split amount is too large.'),
    }),
  )
  .max(MAX_SPLITS, `Split between at most ${MAX_SPLITS + 1} methods.`);

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/** Reads the form's `paymentSplits` JSON (absent or empty = no split). */
export function parsePaymentSplits(
  raw: FormDataEntryValue | null,
): { ok: true; splits: PaymentSplit[] } | { ok: false; error: string } {
  if (raw === null || raw === '' || typeof raw !== 'string') return { ok: true, splits: [] };
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return { ok: false, error: 'Invalid split payment data.' };
  }
  const parsed = splitsSchema.safeParse(json);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid split payment.' };
  }
  return {
    ok: true,
    splits: parsed.data.map((s) => ({ modeId: s.modeId, amount: round2(s.amount) })),
  };
}

/**
 * Why these splits can't be saved against `collecting` (the amount being
 * collected now = new total paid − paid before), or null when they can.
 * The main method must keep at least ₱0.01, and only new money can be split
 * (a correction downwards has nothing to split).
 */
export function splitError(splits: PaymentSplit[], collecting: number): string | null {
  if (splits.length === 0) return null;
  const now = round2(collecting);
  if (now <= 0) return 'A split needs money being collected now: raise the amount paid first.';
  const parts = round2(splits.reduce((sum, s) => sum + s.amount, 0));
  if (parts >= now) {
    return `The split amounts (₱${parts.toFixed(2)}) must be less than the ₱${now.toFixed(2)} being collected now; the rest goes to the main method.`;
  }
  return null;
}

/**
 * The ledger rows for one payment: each split, then the rest on the main
 * method. Without splits it's the single amount on the main method.
 */
export function splitRows(
  collecting: number,
  mainModeId: string | null,
  splits: PaymentSplit[],
): { modeId: string | null; amount: number }[] {
  const rest = round2(collecting - splits.reduce((sum, s) => sum + s.amount, 0));
  return [{ modeId: mainModeId, amount: rest }, ...splits.map((s) => ({ ...s }))];
}
