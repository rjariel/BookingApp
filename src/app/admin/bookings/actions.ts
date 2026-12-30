'use server';

import { and, asc, eq, gte, inArray, lt } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { auth } from '@/auth';
import { db } from '@/db';
import {
  addons,
  bookingAddons,
  bookingItems,
  bookingPayments,
  bookingReceipts,
  bookings,
  clients,
  inventoryItems,
  packageItems,
  packages,
  paymentModes,
  stockLedger,
} from '@/db/schema';
import { logActivity } from '@/lib/activity-log';
import {
  allocateLines,
  editsRecorded,
  isUnchangedLine,
  linePaymentError,
  mainMethod,
  methodDeltas,
  round2,
  type ShownLine,
  shownTotals,
  submittedTotals,
} from '@/lib/addon-payments';
import { startTimeOptions } from '@/lib/availability';
import { applyPaymentMethods } from '@/lib/booking-payment-edits';
import { type PaymentBucket, recordBucketChange } from '@/lib/booking-payments';
import { canEditBookingAddons, canEditBookingItems, isRebookable } from '@/lib/booking-rules';
import { resolvePaidAt } from '@/lib/booking-timing';
import { fileEditRequest, loadEntry } from '@/lib/cash-edit-entries';
import { diffCashEdit, isPaymentEdit, PAID_ON_KEY } from '@/lib/cash-edits';
import { lockKey } from '@/lib/db-lock';
import {
  assertSlotFree,
  loadDaySchedule,
  lockBookingSlots,
  SLOT_TAKEN_STAFF_ERROR,
  SlotTakenError,
} from '@/lib/online-availability';
import { BOOKING_STEP_MIN } from '@/lib/online-booking';
import {
  encodeMethodPayments,
  isMethodOnlyEdit,
  type MethodPayment,
  methodChangeError,
  PAYMENT_METHODS_KEY,
  PICK_PAYMENTS_ERROR,
} from '@/lib/payment-methods';
import { type PaymentSplit, parsePaymentSplits, splitError } from '@/lib/payment-splits';
import { requireModule } from '@/lib/permissions';
import {
  addonUnitPrice,
  calcBookingTotal,
  carriedPackageCredit,
  overpaidAmount,
  overpaymentNoteLine,
  paymentStatusFor,
} from '@/lib/pricing';
import { loadRebookFeeAddon, NO_REBOOK_FEE_ADDON } from '@/lib/rebook-fee';
import { recheckWaitingClosings } from '@/lib/services/closing-recheck';
import { phDateStr, phMonthBounds } from '@/lib/timezone';

// ── Types ──────────────────────────────────────────────────────────────

export type ActionResult<T = void> =
  | { ok: true; data: T }
  | { ok: false; error: string; conflict?: boolean };

/**
 * What a payment save did: `saved` (applied), or `requested` (a staff
 * correction of money already recorded, waiting in Finance → Approvals).
 */
export type PaymentSaveResult = ActionResult<{ status: 'saved' | 'requested' } | undefined>;

/**
 * Changing money already recorded on a booking (lowering what was paid, or
 * switching the method of a paid amount) is an edit, not a new payment: staff
 * send a request with a reason, admins save at once with a reason (logged
 * `admin_edit` with before/after). A new payment saves at once for everyone.
 */
function readChangeReason(formData: FormData): string | null {
  const reason = String(formData.get('changeReason') ?? '').trim();
  return reason.length >= 3 ? reason.slice(0, 500) : null;
}

const REASON_REQUIRED =
  'This changes a payment already recorded. Say why you are changing it (at least 3 characters).';

async function isAdminUser(): Promise<boolean> {
  return (await auth())?.user?.role === 'admin';
}

/** Staff: file a booking payment correction for an admin to approve. */
async function requestPaymentCorrection(
  bookingId: string,
  actorId: string,
  reason: string,
  next: { bucket: 'package' | 'addons'; amount: number; modeId: string | null; paidOn?: string },
): Promise<PaymentSaveResult> {
  const entry = await loadEntry(db, 'booking_payment', bookingId);
  if (!entry) return { ok: false, error: 'Booking not found.' };
  const paidKey = next.bucket === 'package' ? 'packagePaid' : 'addonsPaid';
  const modeKey = next.bucket === 'package' ? 'packageModeId' : 'addonsModeId';
  const newValues = {
    ...entry.values,
    [paidKey]: next.amount.toFixed(2),
    [modeKey]: next.amount > 0 ? next.modeId : null,
    [PAID_ON_KEY]: next.paidOn ?? phDateStr(),
  };
  const changes = diffCashEdit('booking_payment', entry.values, newValues);
  if (changes.length === 0) return { ok: false, error: 'Nothing changed.' };
  const filed = await fileEditRequest(db, {
    kind: 'booking_payment',
    id: bookingId,
    requestedBy: actorId,
    reason,
    oldValues: entry.values,
    newValues,
  });
  if (!filed.ok) return filed;
  await logActivity({
    actorId,
    action: 'edit_requested',
    entityType: 'booking_payment',
    entityId: bookingId,
    summary: {
      requestId: filed.requestId,
      date: entry.date,
      changes,
      oldValues: entry.values,
      newValues,
      reason,
    },
  });
  revalidatePath(`/admin/bookings/${bookingId}`);
  revalidatePath('/admin/finances');
  return { ok: true, data: { status: 'requested' } };
}

/** True when a bucket was paid in several payments, so "its method" is ambiguous. */
async function hasSeveralPayments(bookingId: string, bucket: PaymentBucket): Promise<boolean> {
  const rows = await db
    .select({ id: bookingPayments.id })
    .from(bookingPayments)
    .where(and(eq(bookingPayments.bookingId, bookingId), eq(bookingPayments.bucket, bucket)))
    .limit(2);
  return rows.length > 1;
}

const changeMethodsSchema = z.object({
  paymentIds: z.array(z.string().uuid()).min(1, 'Pick at least one payment to change.').max(100),
  paymentModeId: z.string().uuid('Pick how it was really paid.'),
});

/**
 * Correct how chosen payments of a booking were made (e.g. saved as Cash,
 * really GCash). Amounts and dates stay. Same rule as other payment edits:
 * staff send a request, admins save at once, both with a reason.
 */
export async function changePaymentMethods(
  id: string,
  formData: FormData,
): Promise<PaymentSaveResult> {
  await requireModule('bookings');
  const actorId = await getActorId();
  if (!actorId) return { ok: false, error: 'Sign in again.' };
  const parsed = changeMethodsSchema.safeParse({
    paymentIds: formData.getAll('paymentId'),
    paymentModeId: formData.get('paymentModeId'),
  });
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid input.' };
  }
  const { paymentIds, paymentModeId: modeId } = parsed.data;
  const reason = readChangeReason(formData);
  if (!reason) return { ok: false, error: REASON_REQUIRED };

  const [entry, rows, [mode]] = await Promise.all([
    loadEntry(db, 'booking_payment', id),
    db
      .select({
        id: bookingPayments.id,
        bucket: bookingPayments.bucket,
        amount: bookingPayments.amount,
        modeId: bookingPayments.paymentModeId,
        paidAt: bookingPayments.paidAt,
      })
      .from(bookingPayments)
      .where(and(eq(bookingPayments.bookingId, id), inArray(bookingPayments.id, paymentIds)))
      .orderBy(bookingPayments.paidAt, bookingPayments.createdAt),
    db
      .select({ id: paymentModes.id })
      .from(paymentModes)
      .where(and(eq(paymentModes.id, modeId), eq(paymentModes.active, true)))
      .limit(1),
  ]);
  if (!entry) return { ok: false, error: 'Booking not found.' };
  if (!mode) return { ok: false, error: 'That payment method is no longer offered.' };
  if (rows.length !== new Set(paymentIds).size) return { ok: false, error: PAYMENT_CHANGED };

  const chosen: MethodPayment[] = rows.map(({ paidAt, amount, ...r }) => ({
    ...r,
    amount: parseFloat(amount),
    date: phDateStr(paidAt),
  }));
  const problem = methodChangeError(chosen, modeId);
  if (problem) return { ok: false, error: problem };
  const oldValues = { ...entry.values, [PAYMENT_METHODS_KEY]: encodeMethodPayments(chosen) };
  const newValues = {
    ...entry.values,
    [PAYMENT_METHODS_KEY]: encodeMethodPayments(chosen.map((p) => ({ ...p, modeId }))),
  };

  const admin = await isAdminUser();
  let requestId: string | undefined;
  if (admin) {
    const applied = await db.transaction(async (tx) => {
      // Takes turns with approvals of the same booking (see reviewCashEdit).
      await lockKey(tx, `edit:booking_payment:${id}`);
      return applyPaymentMethods(tx, id, chosen, modeId);
    });
    if (!applied) return { ok: false, error: PAYMENT_CHANGED };
  } else {
    const filed = await fileEditRequest(db, {
      kind: 'booking_payment',
      id,
      requestedBy: actorId,
      reason,
      oldValues,
      newValues,
    });
    if (!filed.ok) return filed;
    requestId = filed.requestId;
  }
  await logActivity({
    actorId,
    action: admin ? 'admin_edit' : 'edit_requested',
    entityType: 'booking_payment',
    entityId: id,
    summary: { ...(requestId && { requestId }), date: entry.date, oldValues, newValues, reason },
  });
  if (admin) await recheckWaitingClosings(actorId);
  revalidatePath(`/admin/bookings/${id}`);
  revalidatePath('/admin/finances');
  revalidatePath('/admin');
  return { ok: true, data: { status: admin ? 'saved' : 'requested' } };
}

// ── Helpers ────────────────────────────────────────────────────────────

async function getActorId(): Promise<string | null> {
  const session = await auth();
  return session?.user?.id ?? null;
}

const LOCKED_ITEMS_ERROR =
  'The package can only be changed on pending or confirmed bookings (admins can also edit completed ones).';
const LOCKED_ADDONS_ERROR =
  'Add-ons cannot be changed on a cancelled, no-show or rebooked booking.';

function isExclusionViolation(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code: string }).code === '23P01'
  );
}

// Drizzle wraps failed queries in `DrizzleQueryError`, whose own `.message` is
// just "Failed query: <sql>\nparams: <params>" — the real Postgres reason
// (constraint violation, missing column, etc.) lives on `.cause`. Unwrap it so
// the UI shows something actionable instead of a raw SQL dump.
function getErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error) {
    const cause = (err as { cause?: unknown }).cause;
    if (cause instanceof Error && cause.message) return cause.message;
    return err.message;
  }
  return fallback;
}

// Collecting more than a booking's total is allowed (a customer sometimes
// leaves the change), but never silently: staff must tick the confirmation
// and give a reason, which is appended to the booking's notes so the extra
// cash can be explained at the end-of-day count. This catches typos such as
// ₱1,500 for ₱150 before they reach the books.
type OverpaymentCheck =
  | { ok: true; amount: number; noteLine: string | null }
  | { ok: false; error: string };

function checkOverpayment(total: number, paid: number, formData: FormData): OverpaymentCheck {
  const amount = overpaidAmount(total, paid);
  if (amount === 0) return { ok: true, amount: 0, noteLine: null };
  const reason = String(formData.get('overpaymentNote') ?? '').trim();
  if (formData.get('overpaymentConfirmed') !== '1' || !reason) {
    return {
      ok: false,
      error: `That's ₱${amount.toFixed(2)} more than the total of ₱${total.toFixed(2)}. Correct the amount, or confirm the overpayment and note why.`,
    };
  }
  if (reason.length > 200) {
    return { ok: false, error: 'Overpayment note is too long (200 characters max).' };
  }
  return { ok: true, amount, noteLine: overpaymentNoteLine(amount, reason) };
}

function appendNoteLine(existing: string | null | undefined, line: string | null): string | null {
  if (!line) return existing || null;
  return existing ? `${existing}\n${line}` : line;
}

// ── Schemas ────────────────────────────────────────────────────────────

const addonLineSchema = z.object({
  addonId: z.string().uuid(),
  qty: z.number().int().min(1),
});

const itemLineSchema = z.object({
  itemId: z.string().uuid(),
  qty: z.number().int().min(1),
});

const createBookingSchema = z.object({
  // Client — either existing id or new inline
  clientId: z.string().uuid().optional(),
  clientName: z.string().min(1).max(200).optional(),
  clientPhone: z.string().max(50).optional(),
  clientEmail: z.union([z.string().email(), z.literal('')]).optional(),

  packageId: z.string().uuid('Package is required'),
  startsAt: z.string().datetime({ offset: true }),
  notes: z.string().max(2000).optional(),
  walkIn: z.boolean().default(false),

  addonsJson: z.string().optional().default('[]'),
  itemsJson: z.string().optional().default('[]'),

  // Package/deposit payment — required.
  amountPaid: z.coerce.number().min(0),
  paymentModeId: z.string().uuid('Payment method is required'),

  // Add-ons payment — optional, separate bucket (e.g. paid in cash at the shop).
  addonsAmountPaid: z.coerce.number().min(0).optional().default(0),
  addonsPaymentModeId: z.string().uuid().optional().or(z.literal('')),

  // "YYYY-MM-DD" (PH) the money was collected, when entered late; blank = now.
  paidOn: z.string().optional(),
});

const statusTransitionMap: Record<string, readonly string[]> = {
  pending: ['confirmed', 'cancelled'],
  confirmed: ['completed', 'cancelled', 'no_show'],
  completed: [],
  cancelled: [],
  no_show: [],
  rebooked: [],
};

const rebookSchema = z.object({
  startsAt: z.string().datetime({ offset: true }),
  feeModeId: z.string().uuid('Pick how the rescheduling fee was paid.'),
  paidOn: z.string().optional(),
  notes: z.string().max(2000).optional(),
});

// ── createClient (inline) ──────────────────────────────────────────────

export async function createClient(formData: FormData): Promise<ActionResult<{ id: string }>> {
  await requireModule('bookings');
  const actorId = await getActorId();
  const name = (formData.get('name') as string | null)?.trim() ?? '';
  const phone = (formData.get('phone') as string | null)?.trim() || null;
  const email = (formData.get('email') as string | null)?.trim() || null;

  if (!name) return { ok: false, error: 'Client name is required.' };
  if (!email || !z.string().email().safeParse(email).success)
    return { ok: false, error: 'Enter a valid client email.' };

  const [client] = await db
    .insert(clients)
    .values({ name, phone, email })
    .returning({ id: clients.id });

  if (!client) return { ok: false, error: 'Failed to create client.' };

  await logActivity({
    actorId,
    action: 'create',
    entityType: 'client',
    entityId: client.id,
    summary: { name },
  });

  revalidatePath('/admin/bookings');
  return { ok: true, data: { id: client.id } };
}

// ── createBooking ──────────────────────────────────────────────────────

export async function createBooking(formData: FormData): Promise<ActionResult<{ id: string }>> {
  await requireModule('bookings');
  const actorId = await getActorId();

  const raw = createBookingSchema.safeParse({
    clientId: formData.get('clientId') || undefined,
    clientName: formData.get('clientName') || undefined,
    clientPhone: formData.get('clientPhone') || undefined,
    clientEmail: formData.get('clientEmail') || undefined,
    packageId: formData.get('packageId'),
    startsAt: formData.get('startsAt'),
    notes: formData.get('notes') || undefined,
    walkIn: formData.get('walkIn') === 'on',
    addonsJson: formData.get('addonsJson') || '[]',
    itemsJson: formData.get('itemsJson') || '[]',
    amountPaid: formData.get('amountPaid'),
    paymentModeId: formData.get('paymentModeId'),
    addonsAmountPaid: formData.get('addonsAmountPaid') || 0,
    addonsPaymentModeId: formData.get('addonsPaymentModeId') || undefined,
    paidOn: formData.get('paidOn') || undefined,
  });

  if (!raw.success) {
    return { ok: false, error: raw.error.issues[0]?.message ?? 'Invalid input.' };
  }

  const paid = resolvePaidAt(raw.data.paidOn, new Date(raw.data.startsAt));
  if (!paid.ok) return { ok: false, error: paid.error };

  const {
    clientId: existingClientId,
    clientName,
    clientPhone,
    clientEmail,
    packageId,
    startsAt: startsAtStr,
    notes,
    walkIn,
    addonsJson,
    itemsJson,
    amountPaid,
    paymentModeId,
    addonsAmountPaid,
    addonsPaymentModeId,
  } = raw.data;

  // A new client needs an email; picking an existing client doesn't.
  if (!existingClientId && !clientEmail?.trim())
    return { ok: false, error: 'Enter the client’s email.' };

  // Parse add-on and item lines
  let addonLines: z.infer<typeof addonLineSchema>[] = [];
  let itemLines: z.infer<typeof itemLineSchema>[] = [];
  try {
    addonLines = z.array(addonLineSchema).parse(JSON.parse(addonsJson));
    itemLines = z.array(itemLineSchema).parse(JSON.parse(itemsJson));
  } catch {
    return { ok: false, error: 'Invalid add-ons or items data.' };
  }

  let overpaidBy = 0;
  try {
    const bookingId = await db.transaction(async (tx) => {
      // 1. Resolve or create client
      let clientId = existingClientId;
      if (!clientId) {
        if (!clientName)
          throw new Error('Select an existing client or provide a name for a new one.');
        const [newClient] = await tx
          .insert(clients)
          .values({
            name: clientName.trim(),
            phone: clientPhone?.trim() || null,
            email: clientEmail?.trim() || null,
          })
          .returning({ id: clients.id });
        if (!newClient) throw new Error('Failed to create client.');
        clientId = newClient.id;
      }

      // 2. Load package (price + duration)
      const [pkg] = await tx
        .select({ price: packages.price, durationMin: packages.durationMin })
        .from(packages)
        .where(and(eq(packages.id, packageId), eq(packages.active, true)))
        .limit(1);

      if (!pkg) throw new Error('Package not found or inactive.');

      // 2.5. Load package items (FREE/INCLUDED with package)
      const pkgItems = await tx
        .select({ itemId: packageItems.itemId, qty: packageItems.qty })
        .from(packageItems)
        .where(eq(packageItems.packageId, packageId));

      // Merge package items with manually added items (manual overrides package qty)
      const allItemLines = [
        ...pkgItems.map((pi) => ({ itemId: pi.itemId, qty: pi.qty })),
        ...itemLines,
      ];
      const uniqueItems = Array.from(new Map(allItemLines.map((i) => [i.itemId, i])).values());

      const startsAt = new Date(startsAtStr);
      const endsAt = new Date(startsAt.getTime() + pkg.durationMin * 60_000);

      // No overlap with any live booking, pending online ones included.
      await lockBookingSlots(tx);
      await assertSlotFree(tx, startsAt, endsAt);

      // 3. Snapshot add-on prices (so total is immutable after price changes)
      const addonPrices: Record<string, string> = {};
      if (addonLines.length > 0) {
        const rows = await tx
          .select({ id: addons.id, price: addons.price, pricePercent: addons.pricePercent })
          .from(addons)
          .where(eq(addons.active, true));
        for (const row of rows) addonPrices[row.id] = addonUnitPrice(row, parseFloat(pkg.price));
      }

      // Validate all add-on IDs are active
      for (const line of addonLines) {
        if (!addonPrices[line.addonId]) {
          throw new Error(`Add-on not found or inactive: ${line.addonId}`);
        }
      }

      // 4. Compute total
      const packagePrice = parseFloat(pkg.price);
      const addonCalcLines = addonLines.map((l) => ({
        unitPrice: parseFloat(addonPrices[l.addonId] ?? '0'),
        qty: l.qty,
      }));
      const addonsTotal = addonCalcLines.reduce((sum, l) => sum + l.unitPrice * l.qty, 0);
      const amountTotal = calcBookingTotal(packagePrice, addonCalcLines);

      // Add-ons are paid via a single, separate bucket (e.g. cash at the shop) —
      // can't exceed what the add-ons actually cost.
      const cappedAddonsAmountPaid = Math.min(addonsAmountPaid, addonsTotal);
      const combinedAmountPaid = amountPaid + cappedAddonsAmountPaid;
      const overpayment = checkOverpayment(amountTotal, combinedAmountPaid, formData);
      if (!overpayment.ok) throw new Error(overpayment.error);
      overpaidBy = overpayment.amount;

      // 5. Derive payment_status server-side (combined package + add-ons)
      const derivedPaymentStatus =
        combinedAmountPaid >= amountTotal ? 'paid' : combinedAmountPaid > 0 ? 'partial' : 'unpaid';

      // Validate payment modes
      const allModeRows = await tx.select({ id: paymentModes.id }).from(paymentModes);
      const validModeIds = new Set(allModeRows.map((m) => m.id));
      if (!validModeIds.has(paymentModeId)) throw new Error('Selected payment mode not found.');
      if (cappedAddonsAmountPaid > 0) {
        if (!addonsPaymentModeId) throw new Error('Add-ons payment method is required.');
        if (!validModeIds.has(addonsPaymentModeId)) {
          throw new Error('Selected add-ons payment mode not found.');
        }
      }

      // 6. Insert booking (exclusion constraint fires here on overlap)
      const [booking] = await tx
        .insert(bookings)
        .values({
          clientId,
          packageId,
          startsAt,
          endsAt,
          amountTotal: String(amountTotal),
          amountPaid: String(combinedAmountPaid),
          paymentStatus: derivedPaymentStatus as 'unpaid' | 'partial' | 'paid',
          paymentModeId,
          addonsAmountPaid: String(cappedAddonsAmountPaid),
          addonsPaymentModeId: cappedAddonsAmountPaid > 0 ? addonsPaymentModeId || null : null,
          notes: appendNoteLine(notes, overpayment.noteLine),
          walkIn,
          createdBy: actorId,
        })
        .returning({ id: bookings.id });

      if (!booking) throw new Error('Failed to create booking.');

      // 6.5. Payment ledger — the deposit and any add-ons payment, dated
      // when collected (now, or the "date paid" for a late entry).
      await recordBucketChange(tx, {
        bookingId: booking.id,
        bucket: 'package',
        oldAmount: 0,
        newAmount: amountPaid,
        oldModeId: null,
        newModeId: paymentModeId,
        recordedBy: actorId,
        paidAt: paid.paidAt,
      });
      await recordBucketChange(tx, {
        bookingId: booking.id,
        bucket: 'addons',
        oldAmount: 0,
        newAmount: cappedAddonsAmountPaid,
        oldModeId: null,
        newModeId: cappedAddonsAmountPaid > 0 ? addonsPaymentModeId || null : null,
        recordedBy: actorId,
        paidAt: paid.paidAt,
      });

      // 7. Insert booking_addons
      if (addonLines.length > 0) {
        await tx.insert(bookingAddons).values(
          addonLines.map((l) => ({
            bookingId: booking.id,
            addonId: l.addonId,
            qty: l.qty,
            unitPrice: addonPrices[l.addonId] ?? '0',
          })),
        );
      }

      // 8. Deduct inventory and write stock_ledger (package items + manual items)
      if (uniqueItems.length > 0) {
        for (const line of uniqueItems) {
          const [item] = await tx
            .select({ quantity: inventoryItems.quantity, name: inventoryItems.name })
            .from(inventoryItems)
            .where(and(eq(inventoryItems.id, line.itemId), eq(inventoryItems.active, true)))
            .limit(1);

          if (!item) throw new Error(`Item ${line.itemId} not found or inactive.`);
          if (item.quantity < line.qty) {
            throw new Error(
              `Insufficient stock for "${item.name}" (have ${item.quantity}, need ${line.qty}).`,
            );
          }

          await tx
            .update(inventoryItems)
            .set({ quantity: item.quantity - line.qty })
            .where(eq(inventoryItems.id, line.itemId));

          await tx.insert(stockLedger).values({
            itemId: line.itemId,
            delta: -line.qty,
            type: 'usage',
            bookingId: booking.id,
            staffId: actorId,
          });
        }

        await tx.insert(bookingItems).values(
          uniqueItems.map((l) => ({
            bookingId: booking.id,
            itemId: l.itemId,
            qty: l.qty,
          })),
        );
      }

      return booking.id;
    });

    await logActivity({
      actorId,
      action: 'create',
      entityType: 'booking',
      entityId: bookingId,
      summary: {
        packageId,
        addonCount: addonLines.length,
        itemCount: itemLines.length,
        ...(walkIn && { walkIn }),
        ...(overpaidBy > 0 && { overpaidBy }),
        ...(raw.data.paidOn && { paidOn: raw.data.paidOn }),
      },
    });

    revalidatePath('/admin/bookings');
    return { ok: true, data: { id: bookingId } };
  } catch (err) {
    if (err instanceof SlotTakenError) {
      return { ok: false, conflict: true, error: SLOT_TAKEN_STAFF_ERROR };
    }
    if (isExclusionViolation(err)) {
      return {
        ok: false,
        conflict: true,
        error:
          'That time slot overlaps an existing booking for this staff member. Please choose a different time.',
      };
    }
    return { ok: false, error: getErrorMessage(err, 'Failed to create booking.') };
  }
}

// ── updateBookingStatus ────────────────────────────────────────────────

export async function updateBookingStatus(id: string, newStatus: string): Promise<ActionResult> {
  await requireModule('bookings');
  const session = await auth();
  const actorId = session?.user?.id ?? null;

  // Permission check: only admin or staff
  if (!session?.user || !['admin', 'staff'].includes(session.user.role)) {
    return { ok: false, error: 'Unauthorized. Only admins and staff can change booking status.' };
  }

  const [booking] = await db
    .select({
      status: bookings.status,
      amountTotal: bookings.amountTotal,
      amountPaid: bookings.amountPaid,
    })
    .from(bookings)
    .where(eq(bookings.id, id))
    .limit(1);

  if (!booking) return { ok: false, error: 'Booking not found.' };

  const allowed = statusTransitionMap[booking.status] ?? [];
  if (!allowed.includes(newStatus)) {
    return {
      ok: false,
      error: `Cannot transition from "${booking.status}" to "${newStatus}".`,
    };
  }

  // An online booking is confirmed by verifying its GCash receipt, which also
  // records the payment. A plain Confirm would skip that.
  if (newStatus === 'confirmed') {
    const [receipt] = await db
      .select({ verifiedAt: bookingReceipts.verifiedAt })
      .from(bookingReceipts)
      .where(eq(bookingReceipts.bookingId, id))
      .limit(1);
    if (receipt && !receipt.verifiedAt) {
      return {
        ok: false,
        error: 'Verify the GCash receipt first. That records the payment and confirms the booking.',
      };
    }
  }

  if (newStatus === 'completed') {
    const balanceDue = parseFloat(booking.amountTotal) - parseFloat(booking.amountPaid);
    if (balanceDue > 0) {
      return {
        ok: false,
        error: `Cannot mark completed: balance of ₱${balanceDue.toFixed(2)} is still due.`,
      };
    }
  }

  await db
    .update(bookings)
    .set({ status: newStatus as typeof booking.status })
    .where(eq(bookings.id, id));

  await logActivity({
    actorId,
    action: 'status_change',
    entityType: 'booking',
    entityId: id,
    summary: { from: booking.status, to: newStatus },
  });

  revalidatePath('/admin/bookings');
  revalidatePath(`/admin/bookings/${id}`);
  return { ok: true, data: undefined };
}

// ── verifyOnlineBooking ────────────────────────────────────────────────

const verifySchema = z.object({
  amount: z.coerce.number().positive('Enter the amount that arrived in GCash.'),
  paymentModeId: z.string().uuid('Select the payment method.'),
  paidOn: z.string().optional(),
});

/**
 * Staff checked an online booking's GCash receipt against the real GCash
 * transaction. In one transaction: records the amount that actually arrived as
 * a package payment (ledger row dated when the client sent it), deducts the
 * package's inventory items, marks the receipt verified, and confirms the
 * booking. A bad receipt is handled by cancelling the booking instead.
 */
export async function verifyOnlineBooking(id: string, formData: FormData): Promise<ActionResult> {
  await requireModule('bookings');
  const actorId = await getActorId();

  const raw = verifySchema.safeParse({
    amount: formData.get('amount'),
    paymentModeId: formData.get('paymentModeId'),
    paidOn: formData.get('paidOn') || undefined,
  });
  if (!raw.success) return { ok: false, error: raw.error.issues[0]?.message ?? 'Invalid input.' };
  const { amount, paymentModeId, paidOn } = raw.data;

  try {
    await db.transaction(async (tx) => {
      const [row] = await tx
        .select({
          status: bookings.status,
          packageId: bookings.packageId,
          amountTotal: bookings.amountTotal,
          amountPaid: bookings.amountPaid,
          addonsAmountPaid: bookings.addonsAmountPaid,
          paymentModeId: bookings.paymentModeId,
          startsAt: bookings.startsAt,
          receiptId: bookingReceipts.id,
          receiptCreatedAt: bookingReceipts.createdAt,
          verifiedAt: bookingReceipts.verifiedAt,
        })
        .from(bookings)
        .innerJoin(bookingReceipts, eq(bookingReceipts.bookingId, bookings.id))
        .where(eq(bookings.id, id))
        .for('update')
        .limit(1);

      if (!row) throw new Error('This booking has no GCash receipt to verify.');
      if (row.verifiedAt) throw new Error('This receipt was already verified.');
      if (row.status !== 'pending') {
        throw new Error('Only pending bookings can be verified. This one is not pending.');
      }

      const [mode] = await tx
        .select({ id: paymentModes.id })
        .from(paymentModes)
        .where(eq(paymentModes.id, paymentModeId))
        .limit(1);
      if (!mode) throw new Error('Selected payment method not found.');

      // When the money was sent: the moment the client submitted the receipt,
      // unless staff picked another day.
      let paidAt = row.receiptCreatedAt;
      if (paidOn && paidOn !== phDateStr(row.receiptCreatedAt)) {
        const resolved = resolvePaidAt(paidOn, row.startsAt);
        if (!resolved.ok) throw new Error(resolved.error);
        paidAt = resolved.paidAt;
      }

      const total = parseFloat(row.amountTotal);
      const addonsPaid = parseFloat(row.addonsAmountPaid);
      const oldPackagePaid = parseFloat(row.amountPaid) - addonsPaid;
      const newPackagePaid = oldPackagePaid + amount;
      const combined = newPackagePaid + addonsPaid;
      if (overpaidAmount(total, combined) > 0) {
        throw new Error(
          `That's more than the booking total of ₱${total.toFixed(2)}. Check the amount, or verify the part that covers the booking and record the rest on the payment form.`,
        );
      }

      await tx
        .update(bookings)
        .set({
          amountPaid: String(combined),
          paymentStatus: paymentStatusFor(total, combined),
          paymentModeId,
          status: 'confirmed',
        })
        .where(eq(bookings.id, id));

      await recordBucketChange(tx, {
        bookingId: id,
        bucket: 'package',
        oldAmount: oldPackagePaid,
        newAmount: newPackagePaid,
        oldModeId: row.paymentModeId,
        newModeId: paymentModeId,
        recordedBy: actorId,
        paidAt,
      });

      // Inventory the package uses, deducted now that the booking is real
      // (online requests don't touch stock while they're unverified).
      const [already] = await tx
        .select({ id: bookingItems.id })
        .from(bookingItems)
        .where(eq(bookingItems.bookingId, id))
        .limit(1);
      if (!already) {
        const pkgItems = await tx
          .select({ itemId: packageItems.itemId, qty: packageItems.qty })
          .from(packageItems)
          .where(eq(packageItems.packageId, row.packageId));
        for (const line of pkgItems) {
          const [item] = await tx
            .select({ quantity: inventoryItems.quantity, name: inventoryItems.name })
            .from(inventoryItems)
            .where(and(eq(inventoryItems.id, line.itemId), eq(inventoryItems.active, true)))
            .limit(1);
          if (!item) throw new Error(`A package item is missing or inactive (${line.itemId}).`);
          if (item.quantity < line.qty) {
            throw new Error(
              `Insufficient stock for "${item.name}" (have ${item.quantity}, need ${line.qty}). Restock it, then verify.`,
            );
          }
          await tx
            .update(inventoryItems)
            .set({ quantity: item.quantity - line.qty })
            .where(eq(inventoryItems.id, line.itemId));
          await tx.insert(stockLedger).values({
            itemId: line.itemId,
            delta: -line.qty,
            type: 'usage',
            bookingId: id,
            staffId: actorId,
          });
        }
        if (pkgItems.length > 0) {
          await tx
            .insert(bookingItems)
            .values(pkgItems.map((l) => ({ bookingId: id, itemId: l.itemId, qty: l.qty })));
        }
      }

      await tx
        .update(bookingReceipts)
        .set({ verifiedAt: new Date(), verifiedBy: actorId })
        .where(eq(bookingReceipts.id, row.receiptId));
    });
  } catch (err) {
    return { ok: false, error: getErrorMessage(err, 'Failed to verify the receipt.') };
  }

  await logActivity({
    actorId,
    action: 'verify_receipt',
    entityType: 'booking',
    entityId: id,
    summary: { amount, ...(paidOn && { paidOn }) },
  });

  revalidatePath('/admin');
  revalidatePath('/admin/bookings');
  revalidatePath(`/admin/bookings/${id}`);
  return { ok: true, data: undefined };
}

// ── updateBookingNotes ─────────────────────────────────────────────────

export async function updateBookingNotes(id: string, formData: FormData): Promise<ActionResult> {
  await requireModule('bookings');
  const actorId = await getActorId();
  const notes = (formData.get('notes') as string | null)?.trim() || null;

  const [existing] = await db
    .select({ id: bookings.id })
    .from(bookings)
    .where(eq(bookings.id, id))
    .limit(1);

  if (!existing) return { ok: false, error: 'Booking not found.' };

  await db.update(bookings).set({ notes }).where(eq(bookings.id, id));

  await logActivity({
    actorId,
    action: 'update_notes',
    entityType: 'booking',
    entityId: id,
  });

  revalidatePath(`/admin/bookings/${id}`);
  return { ok: true, data: undefined };
}

// ── updateBookingPayment (package / deposit portion) ────────────────────

const updatePaymentSchema = z.object({
  amountPaid: z.coerce.number().min(0),
  paymentModeId: z.string().uuid().optional().or(z.literal('')),
  paidOn: z.string().optional(),
});

export async function updateBookingPayment(
  id: string,
  formData: FormData,
): Promise<PaymentSaveResult> {
  await requireModule('bookings');
  const actorId = await getActorId();

  const raw = updatePaymentSchema.safeParse({
    amountPaid: formData.get('amountPaid'),
    paymentModeId: formData.get('paymentModeId') || undefined,
    paidOn: formData.get('paidOn') || undefined,
  });
  if (!raw.success) return { ok: false, error: raw.error.issues[0]?.message ?? 'Invalid input.' };

  const [booking] = await db
    .select({
      id: bookings.id,
      amountTotal: bookings.amountTotal,
      amountPaid: bookings.amountPaid,
      addonsAmountPaid: bookings.addonsAmountPaid,
      paymentModeId: bookings.paymentModeId,
      notes: bookings.notes,
      startsAt: bookings.startsAt,
    })
    .from(bookings)
    .where(eq(bookings.id, id))
    .limit(1);
  if (!booking) return { ok: false, error: 'Booking not found.' };

  const paid = resolvePaidAt(raw.data.paidOn, booking.startsAt);
  if (!paid.ok) return { ok: false, error: paid.error };

  const total = parseFloat(booking.amountTotal);
  const addonsAmountPaid = parseFloat(booking.addonsAmountPaid);
  // `amountPaid` here is the *package/deposit* portion the staff enters. Combine
  // with the (untouched) add-ons portion to get the ledger's amountPaid.
  const packagePaid = raw.data.amountPaid;

  // Guard against the confusing half-saved state where a payment method gets
  // recorded but the amount field was left at 0 — the "Payment method" label
  // would then show e.g. "Cash" while the balance still reads as fully unpaid.
  if (raw.data.paymentModeId && packagePaid <= 0) {
    return {
      ok: false,
      error: 'Enter the amount collected before selecting a payment method.',
    };
  }
  // Every payment needs a method, so cash vs. GCash etc. is always known.
  if (packagePaid > 0 && !raw.data.paymentModeId) {
    return { ok: false, error: 'Select how the payment was made.' };
  }

  const oldPackagePaid = parseFloat(booking.amountPaid) - addonsAmountPaid;

  // Lowering the amount paid or changing how it was paid edits a recorded payment.
  const editing = isPaymentEdit(
    { amount: oldPackagePaid, modeId: booking.paymentModeId },
    { amount: packagePaid, modeId: packagePaid > 0 ? raw.data.paymentModeId || null : null },
  );
  if (
    isMethodOnlyEdit(
      { amount: oldPackagePaid, modeId: booking.paymentModeId },
      { amount: packagePaid, modeId: raw.data.paymentModeId || null },
    ) &&
    (await hasSeveralPayments(id, 'package'))
  ) {
    return { ok: false, error: PICK_PAYMENTS_ERROR };
  }
  const changeReason = editing ? readChangeReason(formData) : null;
  if (editing && !changeReason) return { ok: false, error: REASON_REQUIRED };
  const admin = editing ? await isAdminUser() : false;
  if (editing && !admin) {
    if (!actorId) return { ok: false, error: 'Sign in again.' };
    return requestPaymentCorrection(id, actorId, changeReason as string, {
      bucket: 'package',
      amount: packagePaid,
      modeId: raw.data.paymentModeId || null,
      paidOn: raw.data.paidOn,
    });
  }

  const split = await checkSplits(formData, packagePaid - oldPackagePaid, raw.data.paymentModeId);
  if (!split.ok) return { ok: false, error: split.error };

  const combinedPaid = packagePaid + addonsAmountPaid;
  const paymentStatus = combinedPaid <= 0 ? 'unpaid' : combinedPaid >= total ? 'paid' : 'partial';
  // No upper limit: paying more than the total saves as entered and shows as
  // overpaid on the booking and in the audit.
  const overpaidBy = overpaidAmount(total, combinedPaid);

  const newModeId = packagePaid > 0 ? raw.data.paymentModeId || null : null;

  const outcome = await db.transaction(async (tx) => {
    const now = await lockPaid(tx, id);
    if (!now) return 'changed' as const;
    if (
      !samePeso(now.amountPaid, booking.amountPaid) ||
      !samePeso(now.addonsAmountPaid, booking.addonsAmountPaid) ||
      now.paymentModeId !== booking.paymentModeId
    ) {
      // This same save already went through (double submit): record nothing more.
      if (samePeso(now.amountPaid, combinedPaid) && now.paymentModeId === newModeId) {
        return 'already' as const;
      }
      return 'changed' as const;
    }

    await tx
      .update(bookings)
      .set({
        amountPaid: String(combinedPaid),
        paymentStatus,
        // Defense in depth: never persist a payment method against a zero
        // package payment, even if the guard above is ever bypassed.
        paymentModeId: newModeId,
      })
      .where(eq(bookings.id, id));

    // Ledger: the difference is a payment (or correction), dated when collected.
    await recordBucketChange(tx, {
      bookingId: id,
      bucket: 'package',
      oldAmount: oldPackagePaid,
      newAmount: packagePaid,
      oldModeId: booking.paymentModeId,
      newModeId,
      recordedBy: actorId,
      paidAt: paid.paidAt,
      splits: split.splits,
    });
    return 'saved' as const;
  });
  if (outcome === 'changed') return { ok: false, error: PAYMENT_CHANGED };
  if (outcome === 'already') return { ok: true, data: undefined };

  await logActivity({
    actorId,
    action: editing ? 'admin_edit' : 'update_payment',
    entityType: editing ? 'booking_payment' : 'booking',
    entityId: id,
    summary: {
      amountPaid: combinedPaid,
      paymentStatus,
      ...(split.splits.length > 0 && { splits: split.splits }),
      ...(raw.data.paidOn && { paidOn: raw.data.paidOn }),
      ...(overpaidBy > 0 && { overpaidBy }),
      ...(editing && {
        bucket: 'package',
        oldValues: { packagePaid: oldPackagePaid, packageModeId: booking.paymentModeId },
        newValues: { packagePaid, packageModeId: newModeId },
        reason: changeReason,
      }),
    },
  });
  if (editing && actorId) await recheckWaitingClosings(actorId);

  revalidatePath(`/admin/bookings/${id}`);
  revalidatePath('/admin');
  return { ok: true, data: { status: 'saved' } };
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * The booking's paid amounts, locked until the transaction ends. A payment
 * save re-checks them here: two saves of the same payment (double click,
 * retry, second tab) can't both add it to the ledger.
 */
async function lockPaid(tx: Tx, id: string) {
  const [row] = await tx
    .select({
      amountPaid: bookings.amountPaid,
      addonsAmountPaid: bookings.addonsAmountPaid,
      paymentModeId: bookings.paymentModeId,
      addonsPaymentModeId: bookings.addonsPaymentModeId,
    })
    .from(bookings)
    .where(eq(bookings.id, id))
    .for('update')
    .limit(1);
  return row;
}

const samePeso = (a: string | number, b: string | number) =>
  Math.abs(parseFloat(String(a)) - parseFloat(String(b))) < 0.005;

const PAYMENT_CHANGED =
  'This booking’s payment changed while you were saving. Reload the page and check it before saving again.';

/**
 * The form's split payment (`paymentSplits`), checked against the amount being
 * collected now: every method must exist and differ from the main method, and
 * the main method keeps the rest.
 */
async function checkSplits(
  formData: FormData,
  collecting: number,
  mainModeId: string | null | undefined,
): Promise<{ ok: true; splits: PaymentSplit[] } | { ok: false; error: string }> {
  const parsed = parsePaymentSplits(formData.get('paymentSplits'));
  if (!parsed.ok) return parsed;
  const { splits } = parsed;
  const error = splitError(splits, collecting);
  if (error) return { ok: false, error };
  if (splits.length === 0) return parsed;
  const ids = [...new Set(splits.map((s) => s.modeId))];
  if (ids.length !== splits.length || (mainModeId && ids.includes(mainModeId))) {
    return { ok: false, error: 'Use each payment method only once in a split.' };
  }
  const found = await db
    .select({ id: paymentModes.id })
    .from(paymentModes)
    .where(inArray(paymentModes.id, ids));
  if (found.length !== ids.length)
    return { ok: false, error: 'A split payment method was not found.' };
  return parsed;
}

// ── saveAddonLines ─────────────────────────────────────────────────────

const addonPayLineSchema = z.object({
  addonId: z.string().uuid(),
  qty: z.number().int().min(1),
  modeId: z.string().uuid().nullable(),
  paid: z.number().min(0).max(1_000_000),
});

/**
 * The add-ons form, one payment per line: each line is an add-on, its
 * quantity, a method ("Not paid yet" = none) and the amount paid. New money
 * is recorded per method (one ledger row each, dated `paidOn`). Lowering or
 * moving money already recorded is a correction: admins save it with a
 * reason; staff are sent to Change payment method / an admin.
 */
export async function saveAddonLines(id: string, formData: FormData): Promise<PaymentSaveResult> {
  await requireModule('bookings');
  const actorId = await getActorId();

  let input: z.infer<typeof addonPayLineSchema>[];
  try {
    input = z
      .array(addonPayLineSchema)
      .parse(JSON.parse(String(formData.get('linesJson') ?? '[]')));
  } catch {
    return { ok: false, error: 'Invalid add-ons data.' };
  }
  if (new Set(input.map((l) => l.addonId)).size !== input.length) {
    return {
      ok: false,
      error: 'Each add-on can only be listed once. Change its quantity instead.',
    };
  }
  const paidOn = String(formData.get('paidOn') ?? '') || undefined;
  const note =
    String(formData.get('addonsNote') ?? '')
      .trim()
      .slice(0, 500) || undefined;

  const [booking] = await db
    .select({
      packageId: bookings.packageId,
      status: bookings.status,
      amountPaid: bookings.amountPaid,
      addonsAmountPaid: bookings.addonsAmountPaid,
      addonsPaymentModeId: bookings.addonsPaymentModeId,
      notes: bookings.notes,
      startsAt: bookings.startsAt,
      packageCredit: bookings.packageCredit,
    })
    .from(bookings)
    .where(eq(bookings.id, id))
    .limit(1);
  if (!booking) return { ok: false, error: 'Booking not found.' };

  const current = await db
    .select({
      addonId: bookingAddons.addonId,
      qty: bookingAddons.qty,
      unitPrice: bookingAddons.unitPrice,
      paymentModeId: bookingAddons.paymentModeId,
      amountPaid: bookingAddons.amountPaid,
    })
    .from(bookingAddons)
    .where(eq(bookingAddons.bookingId, id))
    .orderBy(asc(bookingAddons.id));
  const currentById = new Map(current.map((r) => [r.addonId, r]));

  // What the form showed: the ledger spread over the current lines, the same
  // way the booking page does. Saves are compared with this, not the raw
  // ledger, so saving a line unchanged never counts as a correction.
  const ledgerRows = await db
    .select({ modeId: bookingPayments.paymentModeId, amount: bookingPayments.amount })
    .from(bookingPayments)
    .where(and(eq(bookingPayments.bookingId, id), eq(bookingPayments.bucket, 'addons')));
  const shown: ShownLine[] = allocateLines(
    current.map((r) => ({
      total: parseFloat(r.unitPrice) * r.qty,
      modeId: r.paymentModeId,
      paid: r.amountPaid === null ? null : parseFloat(r.amountPaid),
    })),
    ledgerRows.map((r) => ({ modeId: r.modeId, amount: parseFloat(r.amount) })),
  ).map((a, i) => ({ ...a, addonId: current[i]?.addonId ?? '' }));
  const shownById = new Map(shown.map((s) => [s.addonId, s]));
  const linesChanged =
    current.length !== input.length || input.some((l) => currentById.get(l.addonId)?.qty !== l.qty);
  if (linesChanged && !canEditBookingAddons(booking.status)) {
    return { ok: false, error: LOCKED_ADDONS_ERROR };
  }

  const [pkg] = await db
    .select({ price: packages.price })
    .from(packages)
    .where(eq(packages.id, booking.packageId))
    .limit(1);
  if (!pkg) return { ok: false, error: 'Package not found.' };

  // Existing lines keep their sold price; new ones must be on offer.
  const newIds = input.map((l) => l.addonId).filter((a) => !currentById.has(a));
  const priceRows =
    newIds.length === 0
      ? []
      : await db
          .select({
            id: addons.id,
            name: addons.name,
            price: addons.price,
            pricePercent: addons.pricePercent,
          })
          .from(addons)
          .where(and(inArray(addons.id, newIds), eq(addons.active, true)));
  const newPrices = new Map(priceRows.map((r) => [r.id, addonUnitPrice(r, parseFloat(pkg.price))]));
  if (newIds.some((a) => !newPrices.has(a))) {
    return { ok: false, error: 'An add-on was not found or is no longer offered.' };
  }
  const nameRows = await db
    .select({ id: addons.id, name: addons.name })
    .from(addons)
    .where(inArray(addons.id, input.length ? input.map((l) => l.addonId) : [id]));
  const nameOf = new Map(nameRows.map((r) => [r.id, r.name]));

  const priced = input.map((l) => {
    const unitPrice = currentById.get(l.addonId)?.unitPrice ?? newPrices.get(l.addonId) ?? '0';
    const total = round2(parseFloat(unitPrice) * l.qty);
    const paid = round2(l.paid);
    return { ...l, unitPrice, total, paid, modeId: paid > 0 ? l.modeId : null };
  });
  for (const l of priced) {
    const err = linePaymentError({
      name: nameOf.get(l.addonId) ?? 'Add-on',
      ...l,
      unchanged: isUnchangedLine(l, shownById.get(l.addonId)),
    });
    if (err) return { ok: false, error: err };
  }

  // Per-method money: what the form showed vs. what the lines say now.
  const before = shownTotals(shown);
  const after = submittedTotals(priced, shown);
  const deltas = methodDeltas(before, after);
  const editing = editsRecorded(deltas);

  let reason: string | null = null;
  if (editing) {
    if (!(await isAdminUser())) {
      return {
        ok: false,
        error:
          'This lowers or moves an add-ons payment that is already recorded. Use Change payment method under Payment history, or ask an admin to change it.',
      };
    }
    reason = readChangeReason(formData);
    if (!reason) return { ok: false, error: REASON_REQUIRED };
  }

  const paid = resolvePaidAt(paidOn, booking.startsAt);
  if (!paid.ok) return { ok: false, error: paid.error };

  const oldAddonsPaid = parseFloat(booking.addonsAmountPaid);
  // Ledger money no line shows (e.g. ₱0.50 paid above a line's total) stays.
  const newAddonsPaid = round2(oldAddonsPaid + deltas.reduce((sum, d) => sum + d.amount, 0));
  const amountTotal = calcBookingTotal(
    parseFloat(pkg.price),
    priced.map((l) => ({ unitPrice: parseFloat(l.unitPrice), qty: l.qty })),
    parseFloat(booking.packageCredit),
  );
  const newAmountPaid = round2(parseFloat(booking.amountPaid) + (newAddonsPaid - oldAddonsPaid));
  const paymentStatus = paymentStatusFor(amountTotal, newAmountPaid);
  const newModeId = mainMethod(after);
  const notes = note ? appendNoteLine(booking.notes, `Add-ons: ${note}`) : booking.notes;

  const outcome = await db.transaction(async (tx) => {
    const now = await lockPaid(tx, id);
    if (!now) return 'changed' as const;
    if (
      !samePeso(now.amountPaid, booking.amountPaid) ||
      !samePeso(now.addonsAmountPaid, booking.addonsAmountPaid)
    ) {
      if (
        samePeso(now.addonsAmountPaid, newAddonsPaid) &&
        samePeso(now.amountPaid, newAmountPaid)
      ) {
        return 'already' as const; // double submit
      }
      return 'changed' as const;
    }

    await tx.delete(bookingAddons).where(eq(bookingAddons.bookingId, id));
    if (priced.length > 0) {
      await tx.insert(bookingAddons).values(
        priced.map((l) => ({
          bookingId: id,
          addonId: l.addonId,
          qty: l.qty,
          unitPrice: l.unitPrice,
          paymentModeId: l.modeId,
          amountPaid: l.paid.toFixed(2),
        })),
      );
    }
    await tx
      .update(bookings)
      .set({
        amountTotal: String(amountTotal),
        addonsAmountPaid: newAddonsPaid.toFixed(2),
        addonsPaymentModeId: newModeId,
        amountPaid: newAmountPaid.toFixed(2),
        paymentStatus,
        notes,
      })
      .where(eq(bookings.id, id));
    // One ledger row per method that changed: + new money, − corrections.
    for (const d of deltas) {
      await tx.insert(bookingPayments).values({
        bookingId: id,
        bucket: 'addons',
        amount: d.amount.toFixed(2),
        paymentModeId: d.modeId,
        recordedBy: actorId,
        paidAt: paid.paidAt,
      });
    }
    return 'saved' as const;
  });
  if (outcome === 'changed') return { ok: false, error: PAYMENT_CHANGED };
  if (outcome === 'already') return { ok: true, data: undefined };

  await logActivity({
    actorId,
    action: 'update_addons',
    entityType: 'booking',
    entityId: id,
    summary: {
      lines: priced.map((l) => ({
        addonId: l.addonId,
        qty: l.qty,
        modeId: l.modeId,
        paid: l.paid,
      })),
      addonsAmountPaid: newAddonsPaid,
      paymentStatus,
      ...(paidOn && { paidOn }),
      ...(note && { note }),
    },
  });
  if (editing) {
    await logActivity({
      actorId,
      action: 'admin_edit',
      entityType: 'booking_payment',
      entityId: id,
      summary: {
        bucket: 'addons',
        oldValues: before,
        newValues: after,
        ...(paidOn && { paidOn }),
        reason,
      },
    });
    if (actorId) await recheckWaitingClosings(actorId);
  }

  revalidatePath(`/admin/bookings/${id}`);
  revalidatePath('/admin');
  return { ok: true, data: { status: 'saved' } };
}

// ── updateBookingPackage ───────────────────────────────────────────────

export async function updateBookingPackage(
  id: string,
  newPackageId: string,
): Promise<ActionResult> {
  await requireModule('bookings');
  const actorId = await getActorId();

  const [booking] = await db
    .select({
      id: bookings.id,
      packageId: bookings.packageId,
      amountPaid: bookings.amountPaid,
      status: bookings.status,
      packageCredit: bookings.packageCredit,
    })
    .from(bookings)
    .where(eq(bookings.id, id))
    .limit(1);

  if (!booking) return { ok: false, error: 'Booking not found.' };

  // Pending/confirmed for anyone; completed for admins only.
  const session = await auth();
  if (!canEditBookingItems(booking.status, session?.user?.role)) {
    return { ok: false, error: LOCKED_ITEMS_ERROR };
  }

  // Validate new package exists
  const [newPkg] = await db
    .select({ price: packages.price })
    .from(packages)
    .where(eq(packages.id, newPackageId))
    .limit(1);

  if (!newPkg) return { ok: false, error: 'Package not found.' };

  try {
    await db.transaction(async (tx) => {
      // Fetch current add-ons to recalculate total
      const currentAddons = await tx
        .select({ unitPrice: bookingAddons.unitPrice, qty: bookingAddons.qty })
        .from(bookingAddons)
        .where(eq(bookingAddons.bookingId, id));

      const packagePrice = parseFloat(newPkg.price);
      const addonLines = currentAddons.map((a) => ({
        unitPrice: parseFloat(a.unitPrice),
        qty: a.qty,
      }));
      const newTotal = calcBookingTotal(
        packagePrice,
        addonLines,
        parseFloat(booking.packageCredit),
      );

      // Recalculate payment status
      const amountPaid = parseFloat(booking.amountPaid);
      const newPaymentStatus =
        amountPaid <= 0 ? 'unpaid' : amountPaid >= newTotal ? 'paid' : 'partial';

      // Update booking
      await tx
        .update(bookings)
        .set({
          packageId: newPackageId,
          amountTotal: String(newTotal),
          paymentStatus: newPaymentStatus as 'unpaid' | 'partial' | 'paid',
        })
        .where(eq(bookings.id, id));
    });

    await logActivity({
      actorId,
      action: 'update_package',
      entityType: 'booking',
      entityId: id,
      summary: { from: booking.packageId, to: newPackageId },
    });

    revalidatePath(`/admin/bookings/${id}`);
    revalidatePath('/admin/bookings');
    return { ok: true, data: undefined };
  } catch (err) {
    return { ok: false, error: getErrorMessage(err, 'Failed to update package.') };
  }
}

// ── rebookBooking ───────────────────────────────────────────────────────

/**
 * Rebooks a client onto a new date. Creates a *new* booking (same client and
 * package) tagged via `rebookedFromId`, and flips the original booking's
 * status to 'rebooked' so it stops holding its calendar slot.
 *
 * The package money already paid on the original carries over as
 * `packageCredit` (it stays on the original's day in the ledger, so it is
 * never counted twice). The rescheduling fee is added as an add-on line,
 * paid in full now with its own method, so the fee and the package are
 * never mixed up.
 */
export async function rebookBooking(
  originalId: string,
  formData: FormData,
): Promise<ActionResult<{ id: string }>> {
  await requireModule('bookings');
  const session = await auth();
  if (!session?.user || !['admin', 'staff'].includes(session.user.role)) {
    return { ok: false, error: 'Unauthorized. Only admins and staff can rebook.' };
  }
  const actorId = session.user.id;

  const raw = rebookSchema.safeParse({
    startsAt: formData.get('startsAt'),
    feeModeId: formData.get('feeModeId'),
    paidOn: formData.get('paidOn') || undefined,
    notes: formData.get('notes') || undefined,
  });
  if (!raw.success) {
    return { ok: false, error: raw.error.issues[0]?.message ?? 'Invalid input.' };
  }
  const { startsAt: startsAtStr, feeModeId, paidOn, notes } = raw.data;

  const [original] = await db
    .select({
      id: bookings.id,
      clientId: bookings.clientId,
      packageId: bookings.packageId,
      status: bookings.status,
      amountPaid: bookings.amountPaid,
      addonsAmountPaid: bookings.addonsAmountPaid,
      packageCredit: bookings.packageCredit,
      packagePrice: packages.price,
      durationMin: packages.durationMin,
    })
    .from(bookings)
    .innerJoin(packages, eq(bookings.packageId, packages.id))
    .where(eq(bookings.id, originalId))
    .limit(1);

  if (!original) return { ok: false, error: 'Original booking not found.' };

  if (!isRebookable(original.status)) {
    return { ok: false, error: `A "${original.status}" booking cannot be rebooked.` };
  }

  const feeAddon = await loadRebookFeeAddon();
  if (!feeAddon) return { ok: false, error: NO_REBOOK_FEE_ADDON };

  // Validate payment mode up front so the transaction can't fail on it.
  const [mode] = await db
    .select({ id: paymentModes.id })
    .from(paymentModes)
    .where(eq(paymentModes.id, feeModeId))
    .limit(1);
  if (!mode) return { ok: false, error: 'Selected payment mode not found.' };

  const startsAt = new Date(startsAtStr);
  const paid = resolvePaidAt(paidOn, startsAt);
  if (!paid.ok) return { ok: false, error: paid.error };

  const endsAt = new Date(startsAt.getTime() + original.durationMin * 60_000);
  const packagePrice = parseFloat(original.packagePrice);
  const packageCredit = carriedPackageCredit({
    packagePrice,
    packagePaid: parseFloat(original.amountPaid) - parseFloat(original.addonsAmountPaid),
    packageCredit: parseFloat(original.packageCredit),
  });
  const feeUnitPrice = addonUnitPrice(feeAddon, packagePrice);
  const fee = parseFloat(feeUnitPrice);
  const feeLine = [{ unitPrice: fee, qty: 1 }];
  const amountTotal = calcBookingTotal(packagePrice, feeLine, packageCredit);
  const paymentStatus = paymentStatusFor(amountTotal, fee);

  try {
    const newBookingId = await db.transaction(async (tx) => {
      // Re-check status inside the transaction to avoid a race with another
      // rebook/status-change happening between the read above and here.
      const [current] = await tx
        .select({ status: bookings.status })
        .from(bookings)
        .where(eq(bookings.id, originalId))
        .limit(1);
      if (!current) throw new Error('Original booking not found.');
      if (!isRebookable(current.status)) {
        throw new Error(`A "${current.status}" booking cannot be rebooked.`);
      }

      // The new time must be free; the original is ignored (it's released below).
      await lockBookingSlots(tx);
      await assertSlotFree(tx, startsAt, endsAt, originalId);

      const [newBooking] = await tx
        .insert(bookings)
        .values({
          clientId: original.clientId,
          packageId: original.packageId,
          startsAt,
          endsAt,
          amountTotal: String(amountTotal),
          amountPaid: String(fee),
          addonsAmountPaid: String(fee),
          addonsPaymentModeId: fee > 0 ? feeModeId : null,
          paymentStatus,
          notes: notes ?? null,
          createdBy: actorId,
          rebookedFromId: originalId,
          rebookedFromStatus: current.status,
          packageCredit: String(packageCredit),
        })
        .returning({ id: bookings.id });

      if (!newBooking) throw new Error('Failed to create rebooked booking.');

      // The rescheduling fee: one add-on line, paid in full now.
      await tx.insert(bookingAddons).values({
        bookingId: newBooking.id,
        addonId: feeAddon.id,
        qty: 1,
        unitPrice: feeUnitPrice,
        paymentModeId: fee > 0 ? feeModeId : null,
        amountPaid: feeUnitPrice,
      });

      // Ledger: only the fee is new money. The package stays on the original.
      await recordBucketChange(tx, {
        bookingId: newBooking.id,
        bucket: 'addons',
        oldAmount: 0,
        newAmount: fee,
        oldModeId: null,
        newModeId: feeModeId,
        recordedBy: actorId ?? null,
        paidAt: paid.paidAt,
      });

      await tx.update(bookings).set({ status: 'rebooked' }).where(eq(bookings.id, originalId));

      // Deduct the new session's package-included inventory, same as a
      // fresh createBooking() would for this package. Without this, the
      // rebooked session silently consumes items (prints, frames, etc.)
      // that never get reflected in the stock ledger.
      const pkgItems = await tx
        .select({ itemId: packageItems.itemId, qty: packageItems.qty })
        .from(packageItems)
        .where(eq(packageItems.packageId, original.packageId));

      if (pkgItems.length > 0) {
        for (const line of pkgItems) {
          const [item] = await tx
            .select({ quantity: inventoryItems.quantity, name: inventoryItems.name })
            .from(inventoryItems)
            .where(and(eq(inventoryItems.id, line.itemId), eq(inventoryItems.active, true)))
            .limit(1);

          if (!item) throw new Error(`Item ${line.itemId} not found or inactive.`);
          if (item.quantity < line.qty) {
            throw new Error(
              `Insufficient stock for "${item.name}" (have ${item.quantity}, need ${line.qty}).`,
            );
          }

          await tx
            .update(inventoryItems)
            .set({ quantity: item.quantity - line.qty })
            .where(eq(inventoryItems.id, line.itemId));

          await tx.insert(stockLedger).values({
            itemId: line.itemId,
            delta: -line.qty,
            type: 'usage',
            bookingId: newBooking.id,
            staffId: actorId,
          });
        }

        await tx.insert(bookingItems).values(
          pkgItems.map((l) => ({
            bookingId: newBooking.id,
            itemId: l.itemId,
            qty: l.qty,
          })),
        );
      }

      return newBooking.id;
    });

    await logActivity({
      actorId,
      action: 'rebook',
      entityType: 'booking',
      entityId: originalId,
      summary: { rebookedIntoId: newBookingId },
    });
    await logActivity({
      actorId,
      action: 'create',
      entityType: 'booking',
      entityId: newBookingId,
      summary: {
        rebookedFromId: originalId,
        rebookedFromStatus: original.status,
        packageCredit,
        rescheduleFee: fee,
      },
    });

    revalidatePath('/admin/bookings');
    revalidatePath(`/admin/bookings/${originalId}`);
    revalidatePath(`/admin/bookings/${newBookingId}`);
    return { ok: true, data: { id: newBookingId } };
  } catch (err) {
    if (err instanceof SlotTakenError) {
      return { ok: false, conflict: true, error: SLOT_TAKEN_STAFF_ERROR };
    }
    if (isExclusionViolation(err)) {
      return {
        ok: false,
        conflict: true,
        error:
          'That time slot overlaps an existing booking for this staff member. Please choose a different time.',
      };
    }
    return { ok: false, error: getErrorMessage(err, 'Failed to rebook.') };
  }
}

// ── deleteBooking ───────────────────────────────────────────────────────

/**
 * Permanently deletes a single booking and releases any inventory it
 * reserved back into stock. Admin-only.
 */
export async function deleteBooking(id: string): Promise<ActionResult> {
  const session = await auth();
  if (!session?.user?.id || session.user.role !== 'admin') {
    return { ok: false, error: 'Only admins can delete bookings.' };
  }
  const actorId = session.user.id;

  const [booking] = await db
    .select({ id: bookings.id, status: bookings.status, clientId: bookings.clientId })
    .from(bookings)
    .where(eq(bookings.id, id))
    .limit(1);

  if (!booking) return { ok: false, error: 'Booking not found.' };

  try {
    await db.transaction(async (tx) => {
      // Restore any inventory this booking reserved.
      const usedItems = await tx
        .select({ itemId: bookingItems.itemId, qty: bookingItems.qty })
        .from(bookingItems)
        .where(eq(bookingItems.bookingId, id));

      for (const line of usedItems) {
        const [item] = await tx
          .select({ quantity: inventoryItems.quantity })
          .from(inventoryItems)
          .where(eq(inventoryItems.id, line.itemId))
          .limit(1);
        // Item may have since been deleted — nothing to restore it to.
        if (!item) continue;

        await tx
          .update(inventoryItems)
          .set({ quantity: item.quantity + line.qty })
          .where(eq(inventoryItems.id, line.itemId));

        await tx.insert(stockLedger).values({
          itemId: line.itemId,
          delta: line.qty,
          type: 'adjustment',
          bookingId: null,
          staffId: actorId,
        });
      }

      // Drop old usage ledger rows tied to this booking — it's about to be
      // deleted, so keeping orphaned rows around would just be noise.
      await tx.delete(stockLedger).where(eq(stockLedger.bookingId, id));

      // Cascades to booking_items and booking_addons.
      await tx.delete(bookings).where(eq(bookings.id, id));
    });

    await logActivity({
      actorId,
      action: 'delete',
      entityType: 'booking',
      entityId: id,
      summary: { status: booking.status, clientId: booking.clientId },
    });

    revalidatePath('/admin/bookings');
    revalidatePath('/admin/inventory');
    revalidatePath('/admin');

    return { ok: true, data: undefined };
  } catch (err) {
    return { ok: false, error: getErrorMessage(err, 'Failed to delete booking.') };
  }
}

// ── clearBookingsForMonth (testing/reset tool) ─────────────────────────

const clearMonthSchema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/, 'Invalid month.'),
});

/**
 * Deletes every booking that starts within the given PH calendar month and
 * releases any inventory it reserved back into stock. Admin-only — meant for
 * wiping test data between staff test rounds, not day-to-day use.
 */
export async function clearBookingsForMonth(
  month: string,
): Promise<ActionResult<{ count: number; itemsRestored: number }>> {
  const session = await auth();
  if (!session?.user?.id || session.user.role !== 'admin') {
    return { ok: false, error: 'Only admins can clear bookings.' };
  }

  const parsed = clearMonthSchema.safeParse({ month });
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid month.' };
  }

  const actorId = session.user.id;
  const { start, end } = phMonthBounds(parsed.data.month);

  try {
    const result = await db.transaction(async (tx) => {
      const monthBookings = await tx
        .select({ id: bookings.id })
        .from(bookings)
        .where(and(gte(bookings.startsAt, start), lt(bookings.startsAt, end)));

      if (monthBookings.length === 0) {
        return { count: 0, itemsRestored: 0 };
      }

      const bookingIds = monthBookings.map((b) => b.id);

      // Tally reserved inventory across all affected bookings so we restore
      // it in one adjustment per item rather than one per booking.
      const usedItems = await tx
        .select({ itemId: bookingItems.itemId, qty: bookingItems.qty })
        .from(bookingItems)
        .where(inArray(bookingItems.bookingId, bookingIds));

      const restoreMap = new Map<string, number>();
      for (const row of usedItems) {
        restoreMap.set(row.itemId, (restoreMap.get(row.itemId) ?? 0) + row.qty);
      }

      for (const [itemId, qty] of restoreMap) {
        const [item] = await tx
          .select({ quantity: inventoryItems.quantity })
          .from(inventoryItems)
          .where(eq(inventoryItems.id, itemId))
          .limit(1);
        // Item may have since been deleted — nothing to restore it to.
        if (!item) continue;

        await tx
          .update(inventoryItems)
          .set({ quantity: item.quantity + qty })
          .where(eq(inventoryItems.id, itemId));

        await tx.insert(stockLedger).values({
          itemId,
          delta: qty,
          type: 'adjustment',
          bookingId: null,
          staffId: actorId,
        });
      }

      // Drop the old usage ledger rows tied to these bookings — the bookings
      // themselves are about to be deleted, so keeping orphaned rows around
      // would just be noise.
      await tx.delete(stockLedger).where(inArray(stockLedger.bookingId, bookingIds));

      // Cascades to booking_items and booking_addons.
      await tx.delete(bookings).where(inArray(bookings.id, bookingIds));

      return { count: bookingIds.length, itemsRestored: restoreMap.size };
    });

    await logActivity({
      actorId,
      action: 'clear_month',
      entityType: 'booking',
      summary: {
        month: parsed.data.month,
        count: result.count,
        itemsRestored: result.itemsRestored,
      },
    });

    revalidatePath('/admin/bookings');
    revalidatePath('/admin/inventory');
    revalidatePath('/admin');

    return { ok: true, data: result };
  } catch (err) {
    return { ok: false, error: getErrorMessage(err, 'Failed to clear bookings.') };
  }
}

// ── getDaySchedule ─────────────────────────────────────────────────────

export type DaySchedule = {
  /** Start times on the grid for the chosen duration, marked open/booked/unavailable. */
  options: { startsAt: string; status: 'open' | 'booked' | 'unavailable' }[];
  /** Live bookings that day, to warn when a typed time overlaps one. */
  busy: { startsAt: string; endsAt: string }[];
};

/**
 * The PH day's start-time grid for the staff booking form. Unlike `/book` there
 * is no lead time and past times are included, so late entries still work.
 * Saving refuses a time that overlaps a live booking (see `assertSlotFree`).
 */
export async function getDaySchedule(
  date: string,
  durationMin: number,
): Promise<ActionResult<DaySchedule>> {
  await requireModule('bookings');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, error: 'Pick a valid date.' };
  if (!Number.isInteger(durationMin) || durationMin < 0 || durationMin > 24 * 60) {
    return { ok: false, error: 'Pick a package.' };
  }
  const day = await loadDaySchedule(db, date);
  const options = startTimeOptions(
    day.free,
    day.rows,
    durationMin,
    day.windowStart,
    day.windowEnd,
    BOOKING_STEP_MIN,
  );
  return {
    ok: true,
    data: {
      options: options.map((o) => ({ startsAt: o.startsAt.toISOString(), status: o.status })),
      busy: day.rows
        .filter((r) => r.endsAt > r.startsAt)
        .map((r) => ({ startsAt: r.startsAt.toISOString(), endsAt: r.endsAt.toISOString() })),
    },
  };
}
