import 'server-only';
import { and, eq, isNotNull } from 'drizzle-orm';
import type { db } from '@/db';
import {
  bookings,
  cashEditRequests,
  cashIncome,
  cashReports,
  cashWithdrawals,
  clients,
  expenses,
  expenseTypes,
} from '@/db/schema';
import { type CashEditKind, type CashEditValues, normalizeAmount } from '@/lib/cash-edits';
import { phDateStr } from '@/lib/timezone';

// Reads one saved Finance entry in the shape change requests use. Shared by the
// request/approve actions and the Approvals tab (to spot a stale request).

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
  /** Booking payments: the client's name, for display. */
  label?: string;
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
  if (kind === 'booking_payment') {
    const [row] = await ex
      .select({
        startsAt: bookings.startsAt,
        amountPaid: bookings.amountPaid,
        addonsAmountPaid: bookings.addonsAmountPaid,
        paymentModeId: bookings.paymentModeId,
        addonsPaymentModeId: bookings.addonsPaymentModeId,
        client: clients.name,
      })
      .from(bookings)
      .innerJoin(clients, eq(bookings.clientId, clients.id))
      .where(eq(bookings.id, id))
      .limit(1);
    if (!row) return null;
    const date = phDateStr(row.startsAt);
    return {
      // Anyone who may record a booking's payments may ask to correct them.
      ownerId: null,
      date,
      values: {
        // `date` (the session day) rides along for display only.
        date,
        packagePaid: normalizeAmount(parseFloat(row.amountPaid) - parseFloat(row.addonsAmountPaid)),
        packageModeId: row.paymentModeId,
        addonsPaid: normalizeAmount(row.addonsAmountPaid),
        addonsModeId: row.addonsPaymentModeId,
      },
      lockedByAdmin: false,
      label: row.client,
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
 * File a staff change request on one entry. One pending request per entry:
 * the requester's own waiting request is replaced; someone else's blocks it,
 * so two changes never race. Runs in its own transaction.
 */
export async function fileEditRequest(
  database: typeof db,
  req: {
    kind: CashEditKind;
    id: string;
    requestedBy: string;
    reason: string;
    oldValues: CashEditValues;
    newValues: CashEditValues;
  },
): Promise<{ ok: true; requestId: string } | { ok: false; error: string }> {
  const pending = and(
    eq(cashEditRequests.entityType, req.kind),
    eq(cashEditRequests.entityId, req.id),
    eq(cashEditRequests.status, 'pending'),
  );
  const result = await database.transaction(async (tx) => {
    const [waiting] = await tx
      .select({ id: cashEditRequests.id, requestedBy: cashEditRequests.requestedBy })
      .from(cashEditRequests)
      .where(pending)
      .for('update')
      .limit(1);
    if (waiting && waiting.requestedBy !== req.requestedBy) return { blocked: true as const };
    if (waiting) {
      await tx
        .update(cashEditRequests)
        .set({ status: 'superseded' })
        .where(eq(cashEditRequests.id, waiting.id));
    }
    const [row] = await tx
      .insert(cashEditRequests)
      .values({
        entityType: req.kind,
        entityId: req.id,
        requestedBy: req.requestedBy,
        reason: req.reason,
        oldValues: req.oldValues,
        newValues: req.newValues,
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
  return { ok: true, requestId: result.requestId };
}
