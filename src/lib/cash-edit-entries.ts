import 'server-only';
import { and, eq, isNotNull } from 'drizzle-orm';
import type { db } from '@/db';
import { cashIncome, cashReports, cashWithdrawals, expenses, expenseTypes } from '@/db/schema';
import { type CashEditKind, type CashEditValues, normalizeAmount } from '@/lib/cash-edits';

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
