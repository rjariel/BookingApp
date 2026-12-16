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
import { type Entry, loadEntry } from '@/lib/cash-edit-entries';
import {
  CASH_EDIT_KINDS,
  type CashEditKind,
  type CashEditValues,
  changedValues,
  diffCashEdit,
  isStaleRequest,
  normalizeAmount,
  normalizeText,
} from '@/lib/cash-edits';
import { lockKey } from '@/lib/db-lock';
import { requireModule } from '@/lib/permissions';
import { phDateStr, validDateParam } from '@/lib/timezone';
import type { ActionResult } from './actions';

// A saved Finance entry (EOD, cash in, withdrawal, expense): an admin's edit
// applies at once (reason required, logged `admin_edit` with before/after).
// Staff send a request that an admin approves or rejects; until then the entry
// keeps its saved value everywhere (totals, Audit, reports). Every edit,
// request and decision is in the activity log.

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Each editable field's column in its table (see CASH_EDIT_FIELDS). */
const COLUMN: Record<CashEditKind, Record<string, string>> = {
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
  kind: CashEditKind,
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
  kind: z.enum(CASH_EDIT_KINDS),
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

const valueSchemas = {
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
  kind: CashEditKind,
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

function revalidate() {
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
    revalidate();
    return { ok: true, data: { status: 'saved' } };
  }

  // One pending request per entry. Your own waiting request is replaced by the
  // new one; someone else's blocks it, so two changes never race each other.
  const result = await db.transaction(async (tx) => {
    const [waiting] = await tx
      .select({ id: cashEditRequests.id, requestedBy: cashEditRequests.requestedBy })
      .from(cashEditRequests)
      .where(pendingFor(kind, id))
      .for('update')
      .limit(1);
    if (waiting && waiting.requestedBy !== actorId) return { blocked: true as const };
    if (waiting) {
      await tx
        .update(cashEditRequests)
        .set({ status: 'superseded' })
        .where(eq(cashEditRequests.id, waiting.id));
    }
    const [row] = await tx
      .insert(cashEditRequests)
      .values({
        entityType: kind,
        entityId: id,
        requestedBy: actorId,
        reason: changeReason,
        oldValues: entry.values,
        newValues: values,
      })
      .returning({ id: cashEditRequests.id });
    return { blocked: false as const, requestId: row?.id ?? null };
  });
  if (result.blocked) {
    return {
      ok: false,
      error: 'Someone else already asked to change this entry. Wait for an admin to decide on it.',
    };
  }
  if (!result.requestId) return { ok: false, error: 'Failed to send the request.' };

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
      await applyValues(tx, request.entityType, request.entityId, entry.values, request.newValues);
    }
    await tx
      .update(cashEditRequests)
      .set({ status: decision === 'approve' ? 'approved' : 'rejected', ...review })
      .where(eq(cashEditRequests.id, requestId));
    return { request, entry, outcome: 'done' as const };
  });

  if (!result) return { ok: false, error: 'This request was already handled.' };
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
  revalidate();
  return { ok: true, data: undefined };
}
