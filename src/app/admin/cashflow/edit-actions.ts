'use server';

import { and, eq, sql } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { auth } from '@/auth';
import { db } from '@/db';
import {
  cashEditRequests,
  cashIncome,
  cashReports,
  cashWithdrawals,
  expenses,
  expenseTypes,
} from '@/db/schema';
import { logActivity } from '@/lib/activity-log';
import { applyBookingPaymentEdit, applyPaymentMethods } from '@/lib/booking-payment-edits';
import { type Entry, fileEditRequest, loadEntry } from '@/lib/cash-edit-entries';
import {
  CASH_EDIT_KINDS,
  type CashEditKind,
  type CashEditValues,
  changedValues,
  diffCashEdit,
  isStaleRequest,
  normalizeAmount,
  normalizeText,
  PAID_ON_KEY,
} from '@/lib/cash-edits';
import { lockKey } from '@/lib/db-lock';
import { methodPayments } from '@/lib/payment-methods';
import { requireModule } from '@/lib/permissions';
import { recheckWaitingClosings } from '@/lib/services/closing-recheck';
import { phDateStr, validDateParam } from '@/lib/timezone';
import type { ActionResult } from './actions';

// A saved Finance entry (EOD, cash in, withdrawal, expense): an admin's edit
// applies at once (reason required, logged `admin_edit` with before/after).
// Staff send a request that an admin approves or rejects; until then the entry
// keeps its saved value everywhere (totals, Audit, reports). Every edit,
// request and decision is in the activity log. Nobody, admins included,
// approves their own request (enforced in `reviewCashEdit`).
//
// Booking payment corrections are requested from the booking page
// (`updateBookingPayment` / `saveBookingAddons`) and decided here.

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Each editable field's column in its table (see CASH_EDIT_FIELDS). */
const COLUMN: Record<Exclude<CashEditKind, 'booking_payment'>, Record<string, string>> = {
  cash_report: { amount: 'amountReported', notes: 'notes' },
  cash_income: { date: 'date', amount: 'amount', source: 'source', notes: 'notes' },
  cash_withdrawal: { date: 'date', amount: 'amount', reason: 'reason', notes: 'notes' },
  expense: {
    date: 'spentOn',
    amount: 'amount',
    expenseTypeId: 'expenseTypeId',
    paymentModeId: 'paymentModeId',
    description: 'description',
  },
};

/**
 * Write only the fields that differ between the entry as it is now (`current`)
 * and the new values: a description fix never rewrites the amount, date,
 * category or payment method. Returns the fields written.
 */
async function applyValues(
  tx: Tx,
  kind: Exclude<CashEditKind, 'booking_payment'>,
  id: string,
  current: CashEditValues,
  values: CashEditValues,
): Promise<string[]> {
  const changed = changedValues(kind, current, values);
  const fields = Object.keys(changed);
  if (fields.length === 0) return fields;
  const set: Record<string, unknown> = {};
  for (const field of fields) set[COLUMN[kind][field] as string] = changed[field];

  if (kind === 'cash_report') {
    if ('amount' in changed) {
      // Keep the staff's first count, like the Audit page's EOD override does.
      set.originalAmount = sql`coalesce(${cashReports.originalAmount}, ${cashReports.amountReported})`;
    }
    await tx.update(cashReports).set(set).where(eq(cashReports.id, id));
  } else if (kind === 'cash_income') {
    await tx.update(cashIncome).set(set).where(eq(cashIncome.id, id));
  } else if (kind === 'expense') {
    await tx.update(expenses).set(set).where(eq(expenses.id, id));
  } else {
    await tx.update(cashWithdrawals).set(set).where(eq(cashWithdrawals.id, id));
  }
  return fields;
}

function pendingFor(kind: CashEditKind, id: string) {
  return and(
    eq(cashEditRequests.entityType, kind),
    eq(cashEditRequests.entityId, id),
    eq(cashEditRequests.status, 'pending'),
  );
}

// ── Parsing ────────────────────────────────────────────────────────────
const editSchema = z.object({
  // Booking payments are corrected on the booking page, not through this form.
  kind: z.enum(CASH_EDIT_KINDS).exclude(['booking_payment']),
  id: z.string().uuid('Invalid entry.'),
  changeReason: z
    .string()
    .trim()
    .min(3, 'Say why you are changing it (e.g. "miscounted, recounted at 9pm").')
    .max(500, 'Reason is too long.'),
});

const amount = (min: 'zero' | 'positive') =>
  z.coerce
    .number({ message: 'Enter an amount.' })
    .refine((v) => (min === 'zero' ? v >= 0 : v > 0), {
      message: min === 'zero' ? 'Amount must be 0 or greater.' : 'Amount must be greater than 0.',
    })
    .refine((v) => v <= 99_999_999.99, 'Amount is too large.');

const entryDate = z
  .string()
  .refine((v) => validDateParam(v) !== null, 'Invalid date.')
  .refine((v) => v <= phDateStr(), "Date can't be in the future.");

const notes = z.string().max(1000, 'Notes are too long.').optional();

const valueSchemas: Record<Exclude<CashEditKind, 'booking_payment'>, z.ZodTypeAny> = {
  cash_report: z.object({ amount: amount('zero'), notes }),
  cash_income: z.object({
    date: entryDate,
    amount: amount('positive'),
    source: z.string().trim().min(1, 'Source is required.').max(500),
    notes,
  }),
  cash_withdrawal: z.object({
    date: entryDate,
    amount: amount('positive'),
    reason: z.string().trim().min(1, 'Reason is required.').max(500),
    notes,
  }),
  expense: z.object({
    date: entryDate,
    amount: amount('positive'),
    expenseTypeId: z.string().uuid('Pick a category.'),
    paymentModeId: z.string().uuid('Invalid payment method.').optional().or(z.literal('')),
    description: z.string().max(2000, 'Description is too long.').optional(),
  }),
} as const;

/** The typed new values, normalized to the shape `loadEntry` returns. */
function parseValues(
  kind: Exclude<CashEditKind, 'booking_payment'>,
  formData: FormData,
  entry: Entry,
): { ok: true; values: CashEditValues } | { ok: false; error: string } {
  const field = (name: string) => {
    const v = formData.get(name);
    return typeof v === 'string' ? v : undefined;
  };
  const parsed = valueSchemas[kind].safeParse({
    date: field('date'),
    amount: field('amount'),
    source: field('source'),
    reason: field('reason'),
    notes: field('notes'),
    expenseTypeId: field('expenseTypeId'),
    paymentModeId: field('paymentModeId'),
    description: field('description'),
  });
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid input.' };
  }
  const data = parsed.data as Record<string, string | number | undefined>;
  if (kind === 'expense') {
    return {
      ok: true,
      values: {
        date: String(data.date),
        amount: normalizeAmount(data.amount as number),
        expenseTypeId: String(data.expenseTypeId),
        paymentModeId: normalizeText(data.paymentModeId as string | undefined),
        description: normalizeText(data.description as string | undefined),
      },
    };
  }
  const values: CashEditValues = {
    date: kind === 'cash_report' ? entry.date : String(data.date),
    amount: normalizeAmount(data.amount as number),
    notes: normalizeText(data.notes as string | undefined),
  };
  if (kind === 'cash_income') values.source = normalizeText(data.source as string);
  if (kind === 'cash_withdrawal') values.reason = normalizeText(data.reason as string);
  return { ok: true, values };
}

function revalidate(bookingId?: string) {
  if (bookingId) revalidatePath(`/admin/bookings/${bookingId}`);
  revalidatePath('/admin/finances');
  revalidatePath('/admin/cashflow');
  revalidatePath('/admin/expenses', 'layout');
  revalidatePath('/admin/audit');
  revalidatePath('/admin/reports');
  revalidatePath('/admin');
}

// ── Change an entry: admins save directly, staff request ───────────────
export async function submitCashEdit(
  formData: FormData,
): Promise<ActionResult<{ status: 'saved' | 'requested' }>> {
  const head = editSchema.safeParse({
    kind: formData.get('kind'),
    id: formData.get('id'),
    changeReason: formData.get('changeReason'),
  });
  if (!head.success) return { ok: false, error: head.error.issues[0]?.message ?? 'Invalid input.' };
  const { kind, id, changeReason } = head.data;

  // Expenses belong to the Expenses module; the rest to Cash Flow.
  const actorId = await requireModule(kind === 'expense' ? 'expenses' : 'cashflow');
  const session = await auth();
  const isAdmin = session?.user?.role === 'admin';

  const entry = await loadEntry(db, kind, id);
  if (!entry) return { ok: false, error: 'That entry no longer exists.' };
  if (!isAdmin) {
    if (entry.ownerId !== actorId) {
      return { ok: false, error: 'You can only change entries you recorded.' };
    }
    if (entry.lockedByAdmin) {
      return {
        ok: false,
        error: "An admin has confirmed this day's EOD. Ask an admin to change it.",
      };
    }
  }

  const parsed = parseValues(kind, formData, entry);
  if (!parsed.ok) return parsed;
  const { values } = parsed;

  const changes = diffCashEdit(kind, entry.values, values);
  if (changes.length === 0) return { ok: false, error: 'Nothing changed.' };

  if (kind === 'expense' && values.expenseTypeId !== entry.values.expenseTypeId) {
    if (entry.isInventoryPurchase) {
      return {
        ok: false,
        error: "An inventory purchase's category can't change: its stock was already added.",
      };
    }
    const [type] = await db
      .select({ isInventoryPurchase: expenseTypes.isInventoryPurchase })
      .from(expenseTypes)
      .where(eq(expenseTypes.id, values.expenseTypeId ?? ''))
      .limit(1);
    if (!type) return { ok: false, error: 'That category no longer exists.' };
    if (type.isInventoryPurchase) {
      return {
        ok: false,
        error: 'Pick a non-inventory category. Log a new expense for an inventory purchase.',
      };
    }
  }

  if (isAdmin) {
    // Edits and approvals of one entry take turns; re-read it under the lock so
    // a double submit writes (and logs) only once.
    const applied = await db.transaction(async (tx) => {
      await lockKey(tx, `edit:${kind}:${id}`);
      const current = await loadEntry(tx, kind, id);
      if (!current) return null;
      const written = await applyValues(tx, kind, id, current.values, values);
      if (written.length === 0) return { current, changes: [] };
      // The admin's own waiting request is replaced by this edit. Someone else's
      // stays in Approvals; approving it is refused as stale, since the entry changed.
      await tx
        .update(cashEditRequests)
        .set({ status: 'superseded' })
        .where(and(pendingFor(kind, id), eq(cashEditRequests.requestedBy, actorId)));
      return { current, changes: diffCashEdit(kind, current.values, values) };
    });
    if (!applied) return { ok: false, error: 'That entry no longer exists.' };
    // Already saved by the first of a double submit: nothing more to log.
    if (applied.changes.length === 0) return { ok: true, data: { status: 'saved' } };
    await logActivity({
      actorId,
      action: 'admin_edit',
      entityType: kind,
      entityId: id,
      summary: {
        date: entry.date,
        changes: applied.changes,
        oldValues: applied.current.values,
        newValues: values,
        reason: changeReason,
      },
    });
    await recheckWaitingClosings(actorId);
    revalidate();
    return { ok: true, data: { status: 'saved' } };
  }

  // One pending request per entry (see fileEditRequest).
  const filed = await fileEditRequest(db, {
    kind,
    id,
    requestedBy: actorId,
    reason: changeReason,
    oldValues: entry.values,
    newValues: values,
  });
  if (!filed.ok) return filed;
  const result = { requestId: filed.requestId };

  await logActivity({
    actorId,
    action: 'edit_requested',
    entityType: kind,
    entityId: id,
    summary: {
      requestId: result.requestId,
      date: entry.date,
      changes,
      oldValues: entry.values,
      newValues: values,
      reason: changeReason,
    },
  });
  revalidate();
  return { ok: true, data: { status: 'requested' } };
}

// ── Admin: approve / reject ────────────────────────────────────────────
const reviewSchema = z.object({
  requestId: z.string().uuid('Invalid request.'),
  note: z.string().trim().max(500, 'Note is too long.').optional(),
});

async function requireAdmin(): Promise<string | null> {
  const actorId = await requireModule('cashflow');
  const session = await auth();
  return session?.user?.role === 'admin' ? actorId : null;
}

export async function reviewCashEdit(formData: FormData): Promise<ActionResult> {
  const actorId = await requireAdmin();
  if (!actorId) return { ok: false, error: 'Admin access required.' };

  const decision = formData.get('decision');
  if (decision !== 'approve' && decision !== 'reject') {
    return { ok: false, error: 'Invalid decision.' };
  }
  const parsed = reviewSchema.safeParse({
    requestId: formData.get('requestId'),
    note: formData.get('note') || undefined,
  });
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid input.' };
  }
  const { requestId, note } = parsed.data;

  const result = await db.transaction(async (tx) => {
    const [request] = await tx
      .select()
      .from(cashEditRequests)
      .where(and(eq(cashEditRequests.id, requestId), eq(cashEditRequests.status, 'pending')))
      .for('update')
      .limit(1);
    if (!request) return null;
    // Nobody approves their own request, admins included. Rejecting your own
    // is allowed: it withdraws it.
    if (decision === 'approve' && request.requestedBy === actorId) {
      return { request, entry: null, outcome: 'own' as const };
    }
    // Takes turns with direct edits of the same entry (see submitCashEdit).
    await lockKey(tx, `edit:${request.entityType}:${request.entityId}`);
    const review = { reviewedBy: actorId, reviewedAt: new Date(), reviewNote: note ?? null };
    const entry = await loadEntry(tx, request.entityType, request.entityId);
    if (decision === 'approve') {
      if (!entry) {
        await tx
          .update(cashEditRequests)
          .set({ status: 'rejected', ...review, reviewNote: 'The entry no longer exists.' })
          .where(eq(cashEditRequests.id, requestId));
        return { request, entry, outcome: 'missing' as const };
      }
      // The entry changed after the request was made: don't overwrite that
      // unseen change. It stays pending, flagged, until an admin rejects it.
      if (isStaleRequest(request.entityType, entry.values, request.oldValues)) {
        return { request, entry, outcome: 'stale' as const };
      }
      const picked =
        request.entityType === 'booking_payment' ? methodPayments(request.oldValues) : null;
      if (picked) {
        // A method change of chosen payments (the booking's Payment history).
        const to = methodPayments(request.newValues)?.[0]?.modeId;
        if (!to || !(await applyPaymentMethods(tx, request.entityId, picked, to))) {
          return { request, entry, outcome: 'stale' as const };
        }
      } else if (request.entityType === 'booking_payment') {
        // Dated like a direct save would have been: the day the money moved.
        const paidOn = request.newValues[PAID_ON_KEY] ?? null;
        const paidAt =
          paidOn && paidOn < phDateStr() ? new Date(`${paidOn}T12:00:00+08:00`) : new Date();
        await applyBookingPaymentEdit(
          tx,
          request.entityId,
          entry.values,
          request.newValues,
          request.requestedBy,
          paidAt,
        );
      } else {
        await applyValues(
          tx,
          request.entityType,
          request.entityId,
          entry.values,
          request.newValues,
        );
      }
    }
    await tx
      .update(cashEditRequests)
      .set({ status: decision === 'approve' ? 'approved' : 'rejected', ...review })
      .where(eq(cashEditRequests.id, requestId));
    return { request, entry, outcome: 'done' as const };
  });

  if (!result) return { ok: false, error: 'This request was already handled.' };
  if (result.outcome === 'own') {
    return {
      ok: false,
      error: 'You can’t approve your own request. Another admin has to approve it.',
    };
  }
  if (result.outcome === 'missing') return { ok: false, error: 'That entry no longer exists.' };
  if (result.outcome === 'stale') {
    return {
      ok: false,
      error:
        'This entry changed after the request was made, so approving it would overwrite that change. Reject it and ask for a new request.',
    };
  }

  const { request, entry } = result;
  await logActivity({
    actorId,
    action: decision === 'approve' ? 'edit_approved' : 'edit_rejected',
    entityType: request.entityType,
    entityId: request.entityId,
    summary: {
      requestId,
      requestedBy: request.requestedBy,
      date: entry?.date ?? request.oldValues.date ?? null,
      // Against the entry as it stood at review time, not as it was when asked.
      changes: diffCashEdit(
        request.entityType,
        entry?.values ?? request.oldValues,
        request.newValues,
      ),
      oldValues: entry?.values ?? request.oldValues,
      approvedValues: decision === 'approve' ? request.newValues : null,
      reason: request.reason,
      note: note ?? null,
    },
  });
  // A rejection counts too: the closing no longer has a request waiting.
  await recheckWaitingClosings(actorId);
  revalidate(request.entityType === 'booking_payment' ? request.entityId : undefined);
  return { ok: true, data: undefined };
}

// ── Admin: delete an expense ───────────────────────────────────────────
// For an entry that should never have been saved (e.g. a form sent twice).
// Admins only, with a required note. The row is removed; the activity log
// keeps a full copy (`admin_delete`, oldValues + note). Waiting change
// requests for it are closed as superseded, and waiting Daily Closings are
// checked again. Inventory purchases can't be deleted: their stock was added.
const deleteSchema = z.object({
  id: z.string().uuid('Invalid expense.'),
  note: z
    .string()
    .trim()
    .min(3, 'Add a note: why is this expense being deleted?')
    .max(500, 'Note is too long.'),
});

export async function deleteExpense(formData: FormData): Promise<ActionResult> {
  const parsed = deleteSchema.safeParse({ id: formData.get('id'), note: formData.get('note') });
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid input.' };
  }
  const { id, note } = parsed.data;

  const actorId = await requireModule('expenses');
  if ((await auth())?.user?.role !== 'admin') {
    return { ok: false, error: 'Only an admin can delete an expense.' };
  }

  const result = await db.transaction(async (tx) => {
    // Same lock as edits and approvals of this entry, so they can't overlap.
    await lockKey(tx, `edit:expense:${id}`);
    const entry = await loadEntry(tx, 'expense', id);
    if (!entry) return null;
    if (entry.isInventoryPurchase) return { refused: true as const };
    const closed = await tx
      .update(cashEditRequests)
      .set({ status: 'superseded' })
      .where(pendingFor('expense', id))
      .returning({ id: cashEditRequests.id });
    await tx.delete(expenses).where(eq(expenses.id, id));
    return { entry, closedRequests: closed.map((r) => r.id) };
  });

  if (!result) return { ok: false, error: 'That expense was already deleted.' };
  if ('refused' in result) {
    return {
      ok: false,
      error: "An inventory purchase can't be deleted: its stock was already added.",
    };
  }

  await logActivity({
    actorId,
    action: 'admin_delete',
    entityType: 'expense',
    entityId: id,
    summary: {
      date: result.entry.date,
      oldValues: result.entry.values,
      recordedBy: result.entry.ownerId,
      closedRequests: result.closedRequests,
      reason: note,
    },
  });
  await recheckWaitingClosings(actorId);
  revalidate();
  return { ok: true, data: undefined };
}
