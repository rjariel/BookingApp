import 'server-only';
import { and, eq, isNotNull } from 'drizzle-orm';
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
import {
  type CashEditKind,
  type CashEditValues,
  diffCashEdit,
  normalizeAmount,
} from '@/lib/cash-edits';

// Reads a saved Finance entry in the shape change requests use, and files a
// request for it. Shared by the request/approve actions, Audit's Edit EOD and
// the Approvals tab (to spot a stale request).

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type Executor = typeof db | Tx;

export type Entry = {
  ownerId: string | null;
  date: string;
  values: CashEditValues;
  /** An admin confirmed this day's EOD on the Audit page: staff can't change it. */
  lockedByAdmin: boolean;
  /** Expense of an inventory-purchase type: stock already moved, so its type is fixed. */
  isInventoryPurchase?: boolean;
};

export async function loadEntry(
  ex: Executor,
  kind: CashEditKind,
  id: string,
): Promise<Entry | null> {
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
  if (kind === 'expense') {
    const [row] = await ex
      .select({
        date: expenses.spentOn,
        ownerId: expenses.recordedBy,
        amount: expenses.amount,
        expenseTypeId: expenses.expenseTypeId,
        paymentModeId: expenses.paymentModeId,
        description: expenses.description,
        isInventoryPurchase: expenseTypes.isInventoryPurchase,
      })
      .from(expenses)
      .innerJoin(expenseTypes, eq(expenses.expenseTypeId, expenseTypes.id))
      .where(eq(expenses.id, id))
      .limit(1);
    if (!row) return null;
    return {
      ownerId: row.ownerId,
      date: row.date,
      values: {
        date: row.date,
        amount: normalizeAmount(row.amount),
        expenseTypeId: row.expenseTypeId,
        paymentModeId: row.paymentModeId,
        description: row.description,
      },
      lockedByAdmin: false,
      isInventoryPurchase: row.isInventoryPurchase,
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

/**
 * File a change request for a saved entry: the entry itself is untouched until
 * an admin approves. One pending request per entry: your own waiting request
 * is replaced; someone else's blocks this one, so two changes never race.
 * Callers check permissions and validate `values` first. Server-only on
 * purpose (not a Server Action), so it can't be called from the browser.
 */
export async function createEditRequest(input: {
  kind: CashEditKind;
  id: string;
  entry: Entry;
  values: CashEditValues;
  reason: string;
  actorId: string;
}): Promise<{ ok: true; requestId: string } | { ok: false; error: string }> {
  const { kind, id, entry, values, reason, actorId } = input;
  const result = await db.transaction(async (tx) => {
    const pending = and(
      eq(cashEditRequests.entityType, kind),
      eq(cashEditRequests.entityId, id),
      eq(cashEditRequests.status, 'pending'),
    );
    const [waiting] = await tx
      .select({ id: cashEditRequests.id, requestedBy: cashEditRequests.requestedBy })
      .from(cashEditRequests)
      .where(pending)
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
        reason,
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
      changes: diffCashEdit(kind, entry.values, values),
      oldValues: entry.values,
      newValues: values,
      reason,
    },
  });
  return { ok: true, requestId: result.requestId };
}
