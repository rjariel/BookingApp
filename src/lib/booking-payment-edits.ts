import 'server-only';
import { eq } from 'drizzle-orm';
import type { db } from '@/db';
import { bookings } from '@/db/schema';
import { type PaymentBucket, recordBucketChange } from '@/lib/booking-payments';
import type { CashEditValues } from '@/lib/cash-edits';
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
