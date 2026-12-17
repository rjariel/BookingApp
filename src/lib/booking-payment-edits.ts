import 'server-only';
import { and, eq, inArray } from 'drizzle-orm';
import type { db } from '@/db';
import { bookingPayments, bookings } from '@/db/schema';
import { type PaymentBucket, recordBucketChange } from '@/lib/booking-payments';
import type { CashEditValues } from '@/lib/cash-edits';
import { bucketModeAfter, type MethodPayment } from '@/lib/payment-methods';
import { paymentStatusFor } from '@/lib/pricing';

// Applies an approved booking payment correction (Finance → Approvals). The
// direct save on the booking page (`updateBookingPayment`, `saveBookingAddons`)
// does the same work inline; both go through `recordBucketChange`, so the
// ledger gets one dated correction row per changed bucket and earlier days'
// cash figures keep their method.

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const BUCKETS: { bucket: PaymentBucket; paid: string; mode: string }[] = [
  { bucket: 'package', paid: 'packagePaid', mode: 'packageModeId' },
  { bucket: 'addons', paid: 'addonsPaid', mode: 'addonsModeId' },
];

const num = (v: string | null | undefined) => (v ? parseFloat(v) : 0);

/**
 * Move a booking from `current` to `next` (both in `loadEntry` shape). The
 * caller has already locked the entry and checked the request isn't stale.
 */
export async function applyBookingPaymentEdit(
  tx: Tx,
  bookingId: string,
  current: CashEditValues,
  next: CashEditValues,
  recordedBy: string,
  paidAt: Date,
): Promise<void> {
  const [booking] = await tx
    .select({ amountTotal: bookings.amountTotal })
    .from(bookings)
    .where(eq(bookings.id, bookingId))
    .for('update')
    .limit(1);
  if (!booking) return;

  for (const b of BUCKETS) {
    const oldAmount = num(current[b.paid]);
    const newAmount = num(next[b.paid]);
    const oldModeId = current[b.mode] ?? null;
    // A bucket with nothing paid keeps no method (same rule as the direct save).
    const newModeId = newAmount > 0 ? (next[b.mode] ?? null) : null;
    if (Math.round(oldAmount * 100) === Math.round(newAmount * 100) && oldModeId === newModeId) {
      continue;
    }
    await recordBucketChange(tx, {
      bookingId,
      bucket: b.bucket,
      oldAmount,
      newAmount,
      oldModeId,
      newModeId,
      recordedBy,
      paidAt,
    });
  }

  const packagePaid = num(next.packagePaid);
  const addonsPaid = num(next.addonsPaid);
  const combined = packagePaid + addonsPaid;
  const total = parseFloat(booking.amountTotal);
  await tx
    .update(bookings)
    .set({
      amountPaid: combined.toFixed(2),
      addonsAmountPaid: addonsPaid.toFixed(2),
      paymentModeId: packagePaid > 0 ? (next.packageModeId ?? null) : null,
      addonsPaymentModeId: addonsPaid > 0 ? (next.addonsModeId ?? null) : null,
      paymentStatus: paymentStatusFor(total, combined),
    })
    .where(eq(bookings.id, bookingId));
}

/**
 * Switch the chosen payments (`chosen`, as they were when picked) to `modeId`.
 * Each keeps its amount and date, so the money moves between cash and
 * GCash/bank on the day it was paid. Returns false, writing nothing, when one
 * of them has changed or is gone since it was picked.
 */
export async function applyPaymentMethods(
  tx: Tx,
  bookingId: string,
  chosen: MethodPayment[],
  modeId: string,
): Promise<boolean> {
  // Same lock as a payment save, so the two take turns.
  const [booking] = await tx
    .select({ package: bookings.paymentModeId, addons: bookings.addonsPaymentModeId })
    .from(bookings)
    .where(eq(bookings.id, bookingId))
    .for('update')
    .limit(1);
  if (!booking) return false;
  const rows = await tx
    .select({
      id: bookingPayments.id,
      bucket: bookingPayments.bucket,
      amount: bookingPayments.amount,
      modeId: bookingPayments.paymentModeId,
    })
    .from(bookingPayments)
    .where(eq(bookingPayments.bookingId, bookingId));
  const byId = new Map(rows.map((r) => [r.id, r]));
  const unchanged = chosen.every((p) => {
    const now = byId.get(p.id);
    return now && now.modeId === p.modeId && parseFloat(now.amount) === p.amount;
  });
  if (!unchanged) return false;

  const ids = new Set(chosen.map((p) => p.id));
  await tx
    .update(bookingPayments)
    .set({ paymentModeId: modeId })
    .where(and(eq(bookingPayments.bookingId, bookingId), inArray(bookingPayments.id, [...ids])));

  const after = rows.map((r) => (ids.has(r.id) ? { ...r, modeId } : r));
  const modeOf = (bucket: PaymentBucket) =>
    chosen.some((p) => p.bucket === bucket)
      ? bucketModeAfter(
          after.filter((r) => r.bucket === bucket),
          booking[bucket],
          modeId,
        )
      : booking[bucket];
  await tx
    .update(bookings)
    .set({ paymentModeId: modeOf('package'), addonsPaymentModeId: modeOf('addons') })
    .where(eq(bookings.id, bookingId));
  return true;
}
