import 'server-only';
import { and, eq, gte, inArray, lt, sql } from 'drizzle-orm';
import { db } from '@/db';
import {
  bookingPayments,
  bookings,
  cashEditRequests,
  cashIncome,
  cashWithdrawals,
  clients,
  dailyClosings,
  expenses,
  expenseTypes,
  paymentModes,
  storeSettings,
  users,
} from '@/db/schema';
import { CASH_EDIT_KIND_LABELS, type CashEditKind, PAID_ON_KEY } from '@/lib/cash-edits';
import type {
  ClosingBooking,
  ClosingCashIn,
  ClosingExpense,
  ClosingInputs,
  ClosingPayment,
  ClosingPendingEdit,
  ClosingWithdrawal,
} from '@/lib/daily-closing';
import { methodPayments } from '@/lib/payment-methods';
import { addDays, loadAuditDays, round2 } from '@/lib/services/audit-days';
import { PH_TIMEZONE, phDateStr } from '@/lib/timezone';

// Loads what Daily Closing checks, for every day in a range: the Audit page's
// day figures (same maths, `loadAuditDays`) plus the individual records the
// checks look at. Server-only, not a Server Action module: callers check
// permissions first (src/app/admin/finances/closing-actions.ts).

const phStart = (day: string) => new Date(`${day}T00:00:00+08:00`);
const phDay = sql.raw(`'${PH_TIMEZONE}'`);

/** Cash variance tolerance from Settings (pesos, 0 when unset). */
export async function loadClosingTolerance(): Promise<number> {
  const [row] = await db
    .select({ t: storeSettings.closingVarianceTolerance })
    .from(storeSettings)
    .limit(1);
  return row ? parseFloat(row.t) : 0;
}

function entryHref(kind: CashEditKind, id: string, date: string | null): string {
  if (kind === 'expense') return `/admin/expenses/${id}`;
  if (kind === 'booking_payment') return `/admin/bookings/${id}`;
  return `/admin/finances?tab=approvals${date ? `&from=${date}&to=${date}` : ''}`;
}

/** Closing inputs for each day in [start, endInclusive], keyed by date. */
export async function loadClosingInputs(
  start: string,
  endInclusive: string,
): Promise<Map<string, ClosingInputs>> {
  const endEx = addDays(endInclusive, 1);
  const today = phDateStr();

  const paidDay = sql<string>`to_char(${bookingPayments.paidAt} AT TIME ZONE ${phDay}, 'YYYY-MM-DD')`;
  const sessionDay = sql<string>`to_char(${bookings.startsAt} AT TIME ZONE ${phDay}, 'YYYY-MM-DD')`;

  const [days, paymentRows, sessionRows, expenseRows, withdrawalRows, cashInRows, pendingRows] =
    await Promise.all([
      loadAuditDays(start, endInclusive),
      db
        .select({
          id: bookingPayments.id,
          bookingId: bookingPayments.bookingId,
          client: clients.name,
          amount: bookingPayments.amount,
          mode: paymentModes.name,
          paidAt: bookingPayments.paidAt,
          createdAt: bookingPayments.createdAt,
          day: paidDay,
        })
        .from(bookingPayments)
        .innerJoin(bookings, eq(bookingPayments.bookingId, bookings.id))
        .innerJoin(clients, eq(bookings.clientId, clients.id))
        .leftJoin(paymentModes, eq(bookingPayments.paymentModeId, paymentModes.id))
        .where(
          and(
            gte(bookingPayments.paidAt, phStart(start)),
            lt(bookingPayments.paidAt, phStart(endEx)),
          ),
        ),
      db
        .select({ id: bookings.id, day: sessionDay })
        .from(bookings)
        .where(and(gte(bookings.startsAt, phStart(start)), lt(bookings.startsAt, phStart(endEx)))),
      db
        .select({
          id: expenses.id,
          date: expenses.spentOn,
          amount: expenses.amount,
          category: expenseTypes.name,
          description: expenses.description,
          mode: paymentModes.name,
          createdAt: expenses.createdAt,
        })
        .from(expenses)
        .innerJoin(expenseTypes, eq(expenses.expenseTypeId, expenseTypes.id))
        .leftJoin(paymentModes, eq(expenses.paymentModeId, paymentModes.id))
        .where(and(gte(expenses.spentOn, start), lt(expenses.spentOn, endEx))),
      db
        .select({
          id: cashWithdrawals.id,
          date: cashWithdrawals.date,
          amount: cashWithdrawals.amount,
          reason: cashWithdrawals.reason,
          createdAt: cashWithdrawals.createdAt,
        })
        .from(cashWithdrawals)
        .where(and(gte(cashWithdrawals.date, start), lt(cashWithdrawals.date, endEx))),
      db
        .select({
          id: cashIncome.id,
          date: cashIncome.date,
          amount: cashIncome.amount,
          source: cashIncome.source,
          createdAt: cashIncome.createdAt,
        })
        .from(cashIncome)
        .where(and(gte(cashIncome.date, start), lt(cashIncome.date, endEx))),
      db
        .select({
          id: cashEditRequests.id,
          kind: cashEditRequests.entityType,
          entityId: cashEditRequests.entityId,
          oldValues: cashEditRequests.oldValues,
          newValues: cashEditRequests.newValues,
          requester: users.name,
        })
        .from(cashEditRequests)
        .innerJoin(users, eq(cashEditRequests.requestedBy, users.id))
        .where(eq(cashEditRequests.status, 'pending')),
    ]);

  // Every booking touched in the range: a payment, or a session.
  const bookingIds = [
    ...new Set([...paymentRows.map((p) => p.bookingId), ...sessionRows.map((s) => s.id)]),
  ];
  const bookingRows =
    bookingIds.length === 0
      ? []
      : await db
          .select({
            id: bookings.id,
            client: clients.name,
            status: bookings.status,
            total: bookings.amountTotal,
            paid: bookings.amountPaid,
            day: sessionDay,
            ledger: sql<string>`(SELECT COALESCE(SUM(${bookingPayments.amount}), 0) FROM ${bookingPayments} WHERE ${bookingPayments.bookingId} = ${bookings.id})`,
          })
          .from(bookings)
          .innerJoin(clients, eq(bookings.clientId, clients.id))
          .where(inArray(bookings.id, bookingIds));
  const bookingById = new Map(bookingRows.map((b) => [b.id, b]));

  const group = <T>(rows: T[], dayOf: (r: T) => string) => {
    const m = new Map<string, T[]>();
    for (const r of rows) m.set(dayOf(r), [...(m.get(dayOf(r)) ?? []), r]);
    return m;
  };
  const paymentsByDay = group(paymentRows, (p) => p.day);
  const sessionsByDay = group(sessionRows, (s) => s.day);
  const expensesByDay = group(expenseRows, (e) => e.date);
  const withdrawalsByDay = group(withdrawalRows, (w) => w.date);
  const cashInByDay = group(cashInRows, (c) => c.date);

  // A pending request affects the day(s) its entry is on now and would move to.
  const pendingByDay = new Map<string, ClosingPendingEdit[]>();
  for (const r of pendingRows) {
    const affected = new Set(
      // A method change moves money on the days those payments were made.
      (
        methodPayments(r.oldValues)?.map((p) => p.date) ?? [
          r.oldValues.date,
          r.newValues.date,
          r.newValues[PAID_ON_KEY],
        ]
      ).filter((d): d is string => typeof d === 'string' && d >= start && d <= endInclusive),
    );
    const item: ClosingPendingEdit = {
      id: r.id,
      kind: r.kind,
      label: `${CASH_EDIT_KIND_LABELS[r.kind]} (asked by ${r.requester ?? 'someone'})`,
      requestedBy: r.requester ?? 'Someone',
      href: entryHref(r.kind, r.entityId, r.oldValues.date ?? null),
    };
    for (const d of affected) pendingByDay.set(d, [...(pendingByDay.get(d) ?? []), item]);
  }

  const out = new Map<string, ClosingInputs>();
  for (const d of days) {
    const payments: ClosingPayment[] = (paymentsByDay.get(d.date) ?? []).map((p) => ({
      id: p.id,
      bookingId: p.bookingId,
      client: p.client,
      amount: parseFloat(p.amount),
      mode: p.mode,
      paidAt: p.paidAt.toISOString(),
      createdAt: p.createdAt.toISOString(),
      createdDay: phDateStr(p.createdAt),
    }));
    const collected = new Map<string, number>();
    for (const p of payments)
      collected.set(p.bookingId, (collected.get(p.bookingId) ?? 0) + p.amount);
    const sessionIds = new Set((sessionsByDay.get(d.date) ?? []).map((s) => s.id));
    const ids = new Set([...collected.keys(), ...sessionIds]);
    const dayBookings: ClosingBooking[] = [...ids].flatMap((id) => {
      const b = bookingById.get(id);
      if (!b) return [];
      return [
        {
          id,
          client: b.client,
          status: b.status,
          total: parseFloat(b.total),
          paid: parseFloat(b.paid),
          ledgerPaid: round2(parseFloat(b.ledger)),
          sessionToday: sessionIds.has(id),
          collectedToday: round2(collected.get(id) ?? 0),
        },
      ];
    });
    const expenseList: ClosingExpense[] = (expensesByDay.get(d.date) ?? []).map((e) => ({
      id: e.id,
      amount: parseFloat(e.amount),
      category: e.category,
      description: e.description,
      mode: e.mode,
      createdDay: phDateStr(e.createdAt),
    }));
    const withdrawalList: ClosingWithdrawal[] = (withdrawalsByDay.get(d.date) ?? []).map((w) => ({
      id: w.id,
      amount: parseFloat(w.amount),
      reason: w.reason,
      createdDay: phDateStr(w.createdAt),
    }));
    const cashInList: ClosingCashIn[] = (cashInByDay.get(d.date) ?? []).map((c) => ({
      id: c.id,
      amount: parseFloat(c.amount),
      source: c.source,
      createdDay: phDateStr(c.createdAt),
    }));

    out.set(d.date, {
      date: d.date,
      today,
      sales: d.income,
      received: d.received,
      cash: d.cash,
      nonCash: d.nonCash,
      nonCashByMode: d.nonCashByMode,
      expenses: d.expenses,
      cashExpenses: d.cashExpenses,
      withdrawals: d.withdrawals,
      advancesOut: d.advancesOut,
      repayments: d.repayments,
      cashInRecorded: d.cashIncomeRecorded,
      startCash: d.startCash,
      expectedCash: d.expectedCash,
      reported: d.reported,
      eodReportCount: d.eodFilings.length,
      eodFilings: d.eodFilings,
      eodEdit: d.eodEdit
        ? {
            originalAmount: d.eodEdit.originalAmount,
            editedBy: d.eodEdit.editedBy,
            reason: d.eodEdit.reason,
          }
        : null,
      bookings: dayBookings,
      payments,
      expenseList,
      withdrawalList,
      cashInList,
      pendingEdits: pendingByDay.get(d.date) ?? [],
      overpayments: d.overpayments,
    });
  }
  return out;
}

export type ClosingRow = typeof dailyClosings.$inferSelect & {
  submittedByName: string | null;
  reviewedByName: string | null;
};

/** Submitted closings for days in [start, endInclusive], keyed by date. */
export async function loadClosings(
  start: string,
  endInclusive: string,
): Promise<Map<string, ClosingRow>> {
  const rows = await db
    .select({
      closing: dailyClosings,
      submittedByName: sql<
        string | null
      >`(SELECT ${users.name} FROM ${users} WHERE ${users.id} = ${dailyClosings.submittedBy})`,
      reviewedByName: sql<
        string | null
      >`(SELECT ${users.name} FROM ${users} WHERE ${users.id} = ${dailyClosings.reviewedBy})`,
    })
    .from(dailyClosings)
    .where(and(gte(dailyClosings.date, start), lt(dailyClosings.date, addDays(endInclusive, 1))));
  return new Map(
    rows.map((r) => [
      r.closing.date,
      { ...r.closing, submittedByName: r.submittedByName, reviewedByName: r.reviewedByName },
    ]),
  );
}
