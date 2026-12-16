import 'server-only';
import { and, desc, eq, gte, inArray, lt, lte } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { db } from '@/db';
import {
  bookingPayments,
  bookings,
  cashEditRequests,
  cashIncome,
  cashReports,
  cashWithdrawals,
  clients,
  expenses,
  expenseTypes,
  inventoryItems,
  packages,
  paymentModes,
  users,
} from '@/db/schema';
import { type CashEditKind, type CashEditValues, normalizeAmount } from '@/lib/cash-edits';
import { PH_TIMEZONE } from '@/lib/timezone';
import { addDays } from './range';

// One list over the five kinds of money record. Each row is read from its own
// table (nothing is copied or merged), so totals elsewhere can't double-count.

export const TX_TYPES = ['income', 'eod', 'expense', 'cash_in', 'withdrawal'] as const;
export type TxType = (typeof TX_TYPES)[number];

export const TX_TYPE_LABELS: Record<TxType, string> = {
  income: 'Income',
  eod: 'EOD',
  expense: 'Expense',
  cash_in: 'Cash in',
  withdrawal: 'Withdrawal',
};

/** The change-request kind behind each editable type. Income edits live on the booking. */
export const TX_EDIT_KIND: Record<TxType, CashEditKind | null> = {
  income: null,
  eod: 'cash_report',
  expense: 'expense',
  cash_in: 'cash_income',
  withdrawal: 'cash_withdrawal',
};

export type TxStatus = 'active' | 'pending' | 'rejected';
export const TX_STATUS_LABELS: Record<TxStatus, string> = {
  active: 'Active',
  pending: 'Pending approval',
  rejected: 'Change rejected',
};

export type Tx = {
  type: TxType;
  id: string;
  date: string;
  createdAt: Date;
  description: string;
  /** Category id/key for filtering, and its name. */
  categoryKey: string | null;
  categoryName: string | null;
  /** Payment method id, or 'cash' for the cash-only kinds. */
  methodKey: string | null;
  methodName: string | null;
  /** Signed: money out is negative. */
  amount: number;
  createdBy: string | null;
  ownerId: string | null;
  status: TxStatus;
  statusNote: string | null;
  /** Saved values for the edit dialog (null when not editable here). */
  values: CashEditValues | null;
  /** The viewer's own change still waiting, to start the dialog from. */
  myPending: CashEditValues | null;
  /** Expense of an inventory-purchase category: category can't change. */
  categoryLocked: boolean;
  href: string | null;
};

export type TxFilters = {
  type: TxType | null;
  from: string;
  to: string;
  category: string | null;
  method: string | null;
  status: TxStatus | null;
  q: string;
  page: number;
};

export type Viewer = {
  id: string;
  isAdmin: boolean;
  canCash: boolean;
  canExpenses: boolean;
};

export const PAGE_SIZE = 50;

const phDay = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: PH_TIMEZONE });
const phStart = (day: string) => new Date(`${day}T00:00:00+08:00`);

function wants(filters: TxFilters, type: TxType) {
  return filters.type === null || filters.type === type;
}

/**
 * Every record the viewer may see in [from, to], newest first, filtered and
 * paged. Staff see only what they recorded (and expenses if they have the
 * Expenses module); booking income is admin-only, as on Cash Flow before.
 */
export async function loadTransactions(
  filters: TxFilters,
  viewer: Viewer,
): Promise<{ rows: Tx[]; total: number; pageCount: number }> {
  const { from, to } = filters;
  const own = !viewer.isAdmin;
  const recordedBy = alias(users, 'recorded_by_user');

  const [income, eod, cashIn, withdrawals, expenseRows] = await Promise.all([
    viewer.isAdmin && wants(filters, 'income')
      ? db
          .select({
            id: bookingPayments.id,
            bookingId: bookingPayments.bookingId,
            bucket: bookingPayments.bucket,
            amount: bookingPayments.amount,
            paidAt: bookingPayments.paidAt,
            createdAt: bookingPayments.createdAt,
            modeId: bookingPayments.paymentModeId,
            modeName: paymentModes.name,
            clientName: clients.name,
            packageName: packages.name,
            byName: recordedBy.name,
          })
          .from(bookingPayments)
          .innerJoin(bookings, eq(bookingPayments.bookingId, bookings.id))
          .leftJoin(clients, eq(bookings.clientId, clients.id))
          .leftJoin(packages, eq(bookings.packageId, packages.id))
          .leftJoin(paymentModes, eq(bookingPayments.paymentModeId, paymentModes.id))
          .leftJoin(recordedBy, eq(bookingPayments.recordedBy, recordedBy.id))
          .where(
            and(
              gte(bookingPayments.paidAt, phStart(from)),
              lt(bookingPayments.paidAt, phStart(addDays(to, 1))),
            ),
          )
          .orderBy(desc(bookingPayments.paidAt))
      : [],
    viewer.canCash && wants(filters, 'eod')
      ? db
          .select({
            id: cashReports.id,
            date: cashReports.date,
            amount: cashReports.amountReported,
            notes: cashReports.notes,
            createdAt: cashReports.createdAt,
            ownerId: cashReports.staffId,
            byName: users.name,
          })
          .from(cashReports)
          .leftJoin(users, eq(cashReports.staffId, users.id))
          .where(
            and(
              gte(cashReports.date, from),
              lte(cashReports.date, to),
              own ? eq(cashReports.staffId, viewer.id) : undefined,
            ),
          )
      : [],
    viewer.canCash && wants(filters, 'cash_in')
      ? db
          .select({
            id: cashIncome.id,
            date: cashIncome.date,
            amount: cashIncome.amount,
            source: cashIncome.source,
            notes: cashIncome.notes,
            createdAt: cashIncome.createdAt,
            ownerId: cashIncome.recordedBy,
            byName: users.name,
          })
          .from(cashIncome)
          .leftJoin(users, eq(cashIncome.recordedBy, users.id))
          .where(
            and(
              gte(cashIncome.date, from),
              lte(cashIncome.date, to),
              own ? eq(cashIncome.recordedBy, viewer.id) : undefined,
            ),
          )
      : [],
    viewer.canCash && wants(filters, 'withdrawal')
      ? db
          .select({
            id: cashWithdrawals.id,
            date: cashWithdrawals.date,
            amount: cashWithdrawals.amount,
            reason: cashWithdrawals.reason,
            notes: cashWithdrawals.notes,
            createdAt: cashWithdrawals.createdAt,
            ownerId: cashWithdrawals.withdrawnBy,
            byName: users.name,
          })
          .from(cashWithdrawals)
          .leftJoin(users, eq(cashWithdrawals.withdrawnBy, users.id))
          .where(
            and(
              gte(cashWithdrawals.date, from),
              lte(cashWithdrawals.date, to),
              own ? eq(cashWithdrawals.withdrawnBy, viewer.id) : undefined,
            ),
          )
      : [],
    viewer.canExpenses && wants(filters, 'expense')
      ? db
          .select({
            id: expenses.id,
            date: expenses.spentOn,
            amount: expenses.amount,
            description: expenses.description,
            qty: expenses.qty,
            createdAt: expenses.createdAt,
            ownerId: expenses.recordedBy,
            typeId: expenses.expenseTypeId,
            typeName: expenseTypes.name,
            isInventoryPurchase: expenseTypes.isInventoryPurchase,
            modeId: expenses.paymentModeId,
            modeName: paymentModes.name,
            itemName: inventoryItems.name,
            byName: users.name,
          })
          .from(expenses)
          .innerJoin(expenseTypes, eq(expenses.expenseTypeId, expenseTypes.id))
          .leftJoin(paymentModes, eq(expenses.paymentModeId, paymentModes.id))
          .leftJoin(inventoryItems, eq(expenses.inventoryItemId, inventoryItems.id))
          .leftJoin(users, eq(expenses.recordedBy, users.id))
          .where(and(gte(expenses.spentOn, from), lte(expenses.spentOn, to)))
      : [],
  ]);

  const base = { status: 'active' as TxStatus, statusNote: null, myPending: null };
  const all: Tx[] = [
    ...income.map(
      (r): Tx => ({
        ...base,
        type: 'income',
        id: r.id,
        date: phDay(r.paidAt),
        createdAt: r.createdAt,
        description: [r.clientName, r.packageName].filter(Boolean).join(' · ') || 'Booking',
        categoryKey: r.bucket,
        categoryName: r.bucket === 'addons' ? 'Add-ons' : 'Package',
        methodKey: r.modeId,
        methodName: r.modeName,
        amount: parseFloat(r.amount),
        createdBy: r.byName,
        ownerId: null,
        values: null,
        categoryLocked: false,
        href: `/admin/bookings/${r.bookingId}`,
      }),
    ),
    ...eod.map(
      (r): Tx => ({
        ...base,
        type: 'eod',
        id: r.id,
        date: r.date,
        createdAt: r.createdAt,
        description: r.notes ? `Cash count · ${r.notes}` : 'Cash count',
        categoryKey: null,
        categoryName: null,
        methodKey: 'cash',
        methodName: 'Cash',
        amount: parseFloat(r.amount),
        createdBy: r.byName,
        ownerId: r.ownerId,
        values: { date: r.date, amount: normalizeAmount(r.amount), notes: r.notes },
        categoryLocked: false,
        href: null,
      }),
    ),
    ...cashIn.map(
      (r): Tx => ({
        ...base,
        type: 'cash_in',
        id: r.id,
        date: r.date,
        createdAt: r.createdAt,
        description: r.notes ? `${r.source} · ${r.notes}` : r.source,
        categoryKey: null,
        categoryName: null,
        methodKey: 'cash',
        methodName: 'Cash',
        amount: parseFloat(r.amount),
        createdBy: r.byName,
        ownerId: r.ownerId,
        values: {
          date: r.date,
          amount: normalizeAmount(r.amount),
          source: r.source,
          notes: r.notes,
        },
        categoryLocked: false,
        href: null,
      }),
    ),
    ...withdrawals.map(
      (r): Tx => ({
        ...base,
        type: 'withdrawal',
        id: r.id,
        date: r.date,
        createdAt: r.createdAt,
        description: r.notes ? `${r.reason} · ${r.notes}` : r.reason,
        categoryKey: null,
        categoryName: null,
        methodKey: 'cash',
        methodName: 'Cash',
        amount: -parseFloat(r.amount),
        createdBy: r.byName,
        ownerId: r.ownerId,
        values: {
          date: r.date,
          amount: normalizeAmount(r.amount),
          reason: r.reason,
          notes: r.notes,
        },
        categoryLocked: false,
        href: null,
      }),
    ),
    ...expenseRows.map(
      (r): Tx => ({
        ...base,
        type: 'expense',
        id: r.id,
        date: r.date,
        createdAt: r.createdAt,
        description:
          [r.description, r.itemName ? `${r.itemName} × ${r.qty ?? '?'}` : null]
            .filter(Boolean)
            .join(' · ') || '—',
        categoryKey: r.typeId,
        categoryName: r.typeName,
        methodKey: r.modeId,
        methodName: r.modeName,
        amount: -parseFloat(r.amount),
        createdBy: r.byName,
        ownerId: r.ownerId,
        values: {
          date: r.date,
          amount: normalizeAmount(r.amount),
          expenseTypeId: r.typeId,
          paymentModeId: r.modeId,
          description: r.description,
        },
        categoryLocked: r.isInventoryPurchase,
        href: `/admin/expenses/${r.id}`,
      }),
    ),
  ];

  await attachEditStatus(all, viewer.id);

  const q = filters.q.trim().toLowerCase();
  const filtered = all
    .filter((t) => !filters.category || t.categoryKey === filters.category)
    .filter((t) => !filters.method || t.methodKey === filters.method)
    .filter((t) => !filters.status || t.status === filters.status)
    .filter(
      (t) =>
        !q ||
        [t.description, t.createdBy, t.categoryName, t.methodName, TX_TYPE_LABELS[t.type]]
          .filter(Boolean)
          .some((v) => String(v).toLowerCase().includes(q)),
    )
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.getTime() - a.createdAt.getTime());

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const page = Math.min(Math.max(1, filters.page), pageCount);
  return {
    rows: filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    total: filtered.length,
    pageCount,
  };
}

/**
 * Status from each entry's latest change request: waiting → Pending approval,
 * rejected → Change rejected (the saved values still stand). One query for
 * every listed entry.
 */
async function attachEditStatus(rows: Tx[], viewerId: string): Promise<void> {
  const editable = rows.filter((r) => TX_EDIT_KIND[r.type]);
  if (editable.length === 0) return;
  const requests = await db
    .select({
      entityType: cashEditRequests.entityType,
      entityId: cashEditRequests.entityId,
      status: cashEditRequests.status,
      requestedBy: cashEditRequests.requestedBy,
      reviewedBy: cashEditRequests.reviewedBy,
      newValues: cashEditRequests.newValues,
      reviewNote: cashEditRequests.reviewNote,
    })
    .from(cashEditRequests)
    .where(
      inArray(
        cashEditRequests.entityId,
        editable.map((r) => r.id),
      ),
    )
    .orderBy(desc(cashEditRequests.createdAt));

  const latest = new Map<string, (typeof requests)[number]>();
  for (const r of requests) {
    const key = `${r.entityType}:${r.entityId}`;
    if (!latest.has(key)) latest.set(key, r);
  }
  for (const row of editable) {
    const r = latest.get(`${TX_EDIT_KIND[row.type]}:${row.id}`);
    if (!r) continue;
    if (r.status === 'pending') {
      row.status = 'pending';
      if (r.requestedBy === viewerId) row.myPending = r.newValues;
    } else if (r.status === 'rejected' && r.reviewedBy !== r.requestedBy) {
      // (Rejected by its own author = withdrawn: the entry is simply active.)
      row.status = 'rejected';
      row.statusNote = r.reviewNote;
    }
  }
}
