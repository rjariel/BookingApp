'use server';

import { and, eq, isNotNull, sql } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { auth } from '@/auth';
import { db } from '@/db';
import { cashEditRequests, cashIncome, cashReports, cashWithdrawals } from '@/db/schema';
import { logActivity } from '@/lib/activity-log';
import {
  CASH_EDIT_KINDS,
  type CashEditKind,
  type CashEditValues,
  diffCashEdit,
  normalizeAmount,
  normalizeText,
} from '@/lib/cash-edits';
import { requireModule } from '@/lib/permissions';
import { phDateStr, validDateParam } from '@/lib/timezone';
import type { ActionResult } from './actions';

// Staff change a saved Cash Flow entry by asking; an admin approves or rejects.
// Until then the entry keeps its saved value everywhere (totals, Audit, reports).
// Admins edit directly, and every edit is logged with what it was and why.

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Executor = typeof db | Tx;

type Entry = {
  ownerId: string | null;
  date: string;
  values: CashEditValues;
  /** An admin confirmed this day's EOD on the Audit page: staff can't change it. */
  lockedByAdmin: boolean;
};

async function loadEntry(ex: Executor, kind: CashEditKind, id: string): Promise<Entry | null> {
  if (kind === 'cash_report') {
    const [row] = await ex
      .select({
        date: cashReports.date,
        staffId: cashReports.staffId,
        amount: cashReports.amountReported,
        notes: cashReports.notes,
      })
      .from(cashReports)
      .where(eq(cashReports.id, id))
      .limit(1);
    if (!row) return null;
    const [lock] = await ex
      .select({ id: cashReports.id })
      .from(cashReports)
      .where(and(eq(cashReports.date, row.date), isNotNull(cashReports.editedBy)))
      .limit(1);
    return {
      ownerId: row.staffId,
      date: row.date,
      // `date` rides along for display only: an EOD report's date can't be changed.
      values: { date: row.date, amount: normalizeAmount(row.amount), notes: row.notes },
      lockedByAdmin: Boolean(lock),
    };
  }
  if (kind === 'cash_income') {
    const [row] = await ex
      .select({
        date: cashIncome.date,
        ownerId: cashIncome.recordedBy,
        amount: cashIncome.amount,
        source: cashIncome.source,
        notes: cashIncome.notes,
      })
      .from(cashIncome)
      .where(eq(cashIncome.id, id))
      .limit(1);
    if (!row) return null;
    return {
      ownerId: row.ownerId,
      date: row.date,
      values: {
        date: row.date,
        amount: normalizeAmount(row.amount),
        source: row.source,
        notes: row.notes,
      },
      lockedByAdmin: false,
    };
  }
  const [row] = await ex
    .select({
      date: cashWithdrawals.date,
      ownerId: cashWithdrawals.withdrawnBy,
      amount: cashWithdrawals.amount,
      reason: cashWithdrawals.reason,
      notes: cashWithdrawals.notes,
    })
    .from(cashWithdrawals)
    .where(eq(cashWithdrawals.id, id))
    .limit(1);
  if (!row) return null;
  return {
    ownerId: row.ownerId,
    date: row.date,
    values: {
      date: row.date,
      amount: normalizeAmount(row.amount),
      reason: row.reason,
      notes: row.notes,
    },
    lockedByAdmin: false,
  };
}

function required(values: CashEditValues, field: string): string {
  const value = values[field];
  if (value === null || value === undefined) throw new Error(`Cash edit is missing "${field}".`);
  return value;
}

async function applyValues(tx: Tx, kind: CashEditKind, id: string, values: CashEditValues) {
  if (kind === 'cash_report') {
    await tx
      .update(cashReports)
      .set({
        amountReported: required(values, 'amount'),
        notes: values.notes ?? null,
        // Keep the staff's first count, like the Audit page's EOD override does.
        originalAmount: sql`coalesce(${cashReports.originalAmount}, ${cashReports.amountReported})`,
      })
      .where(eq(cashReports.id, id));
  } else if (kind === 'cash_income') {
    await tx
      .update(cashIncome)
      .set({
        date: required(values, 'date'),
        amount: required(values, 'amount'),
        source: required(values, 'source'),
        notes: values.notes ?? null,
      })
      .where(eq(cashIncome.id, id));
  } else {
    await tx
      .update(cashWithdrawals)
      .set({
        date: required(values, 'date'),
        amount: required(values, 'amount'),
        reason: required(values, 'reason'),
        notes: values.notes ?? null,
      })
      .where(eq(cashWithdrawals.id, id));
  }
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
  });
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid input.' };
  }
  const data = parsed.data as Record<string, string | number | undefined>;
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
  revalidatePath('/admin/cashflow');
  revalidatePath('/admin/audit');
}

// ── Staff: request a change · Admin: edit directly ─────────────────────
export async function submitCashEdit(
  formData: FormData,
): Promise<ActionResult<{ status: 'applied' | 'requested' }>> {
  const actorId = await requireModule('cashflow');
  const session = await auth();
  const isAdmin = session?.user?.role === 'admin';

  const head = editSchema.safeParse({
    kind: formData.get('kind'),
    id: formData.get('id'),
    changeReason: formData.get('changeReason'),
  });
  if (!head.success) return { ok: false, error: head.error.issues[0]?.message ?? 'Invalid input.' };
  const { kind, id, changeReason } = head.data;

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

  if (isAdmin) {
    await db.transaction(async (tx) => {
      await applyValues(tx, kind, id, values);
      // A direct admin edit settles any staff request still waiting on this entry.
      await tx
        .update(cashEditRequests)
        .set({
          status: 'superseded',
          reviewedBy: actorId,
          reviewedAt: new Date(),
          reviewNote: 'Replaced by an admin edit.',
        })
        .where(pendingFor(kind, id));
    });
    await logActivity({
      actorId,
      action: 'admin_edit',
      entityType: kind,
      entityId: id,
      summary: { date: entry.date, changes, reason: changeReason },
    });
    revalidate();
    return { ok: true, data: { status: 'applied' } };
  }

  // One pending request per entry: a new one replaces the one still waiting.
  const requestId = await db.transaction(async (tx) => {
    await tx.update(cashEditRequests).set({ status: 'superseded' }).where(pendingFor(kind, id));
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
    return row?.id ?? null;
  });
  if (!requestId) return { ok: false, error: 'Failed to send the request.' };

  await logActivity({
    actorId,
    action: 'edit_requested',
    entityType: kind,
    entityId: id,
    summary: { requestId, date: entry.date, changes, reason: changeReason },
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

    const review = { reviewedBy: actorId, reviewedAt: new Date(), reviewNote: note ?? null };
    const entry = await loadEntry(tx, request.entityType, request.entityId);
    if (decision === 'approve') {
      if (!entry) {
        await tx
          .update(cashEditRequests)
          .set({ status: 'rejected', ...review, reviewNote: 'The entry no longer exists.' })
          .where(eq(cashEditRequests.id, requestId));
        return { request, entry, missing: true as const };
      }
      await applyValues(tx, request.entityType, request.entityId, request.newValues);
    }
    await tx
      .update(cashEditRequests)
      .set({ status: decision === 'approve' ? 'approved' : 'rejected', ...review })
      .where(eq(cashEditRequests.id, requestId));
    return { request, entry, missing: false as const };
  });

  if (!result) return { ok: false, error: 'This request was already handled.' };
  if (result.missing) return { ok: false, error: 'That entry no longer exists.' };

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
      reason: request.reason,
      note: note ?? null,
    },
  });
  revalidate();
  return { ok: true, data: undefined };
}
