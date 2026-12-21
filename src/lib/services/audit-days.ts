import 'server-only';
import { and, desc, eq, gte, lt, lte, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { db } from '@/db';
import {
  cashAdvances,
  cashIncome,
  cashReports,
  cashWithdrawals,
  dailyDuty,
  expenses,
  expenseTypes,
  monthlyOpeningCash,
  paymentModes,
  users,
} from '@/db/schema';
import { expectedDrawerCash, isOpeningCashTracked } from '@/lib/audit';
import {
  type DayBookingPayment,
  loadDailyBookingPayments,
  loadDailyNonCashByMode,
  loadDailyPayments,
  loadDailySales,
  loadOverpayments,
  loadPrepaidSessions,
} from '@/lib/booking-payments';
import type {
  AuditDay,
  AuditEodEdit,
  AuditEodFiling,
  AuditExpenseItem,
  AuditOverpayment,
  OpeningCash,
} from '@/lib/services/reports';

// Per-day audit figures, shared by the Audit page (src/lib/services/reports.ts)
// and Daily Closing (src/lib/services/daily-closing.ts). Server-only and not a
// Server Action module: callers check permissions first.

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Add (or subtract) whole days to a "YYYY-MM-DD" calendar date, via
 * Date.UTC/getUTC* so it's independent of the server's local timezone.
 */
export function addDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const utc = new Date(Date.UTC(y ?? 0, (m ?? 1) - 1, (d ?? 1) + days));
  return utc.toISOString().slice(0, 10);
}

/**
 * The day's payments plus sessions that day paid in advance. A session that
 * also had money collected today (add-ons, the balance) already has its own
 * row, which shows and counts the earlier payments too, so it isn't listed twice.
 */
function withPrepaidSessions(
  paid: DayBookingPayment[],
  prepaid: DayBookingPayment[],
): DayBookingPayment[] {
  const listed = new Set(paid.map((b) => b.bookingId));
  return [...paid, ...prepaid.filter((b) => !listed.has(b.bookingId))];
}

/**
 * Per-day audit figures for every date in [start, endInclusive] (PH calendar
 * dates). Income (sales) is auto-computed from bookings (packages + add-ons,
 * any payment mode), each payment on its sales day: an advance booking's
 * deposit counts on the session day, with the balance paid there. Cash and
 * non-cash figures (and the drawer) follow the day the money was collected.
 * Expenses pulls every Expenses-module entry regardless of type, broken down
 * per item.
 *
 * The EOD report is a drawer count, so `variance` is Reported EOD minus the
 * cash the drawer should hold (`expectedDrawerCash`): the day's starting cash
 * (previous EOD, or the month's counted opening cash on the 1st) + cash
 * booking payments + advance repayments − cash expenses − withdrawals − staff
 * advances. GCash and other non-cash payments never touch the drawer.
 */
export async function loadAuditDays(
  start: string,
  endInclusive: string,
): Promise<Omit<AuditDay, 'dayNumber' | 'inMonth'>[]> {
  const endExclusive = addDays(endInclusive, 1);

  const reportStaff = alias(users, 'report_staff');

  // Drawer cash chains from one EOD report to the next, so cash figures are
  // loaded from the day after the last report before the range.
  const [anchor] = await db
    .select({
      date: cashReports.date,
      amount: sql<string>`sum(${cashReports.amountReported})`,
    })
    .from(cashReports)
    .where(lt(cashReports.date, start))
    .groupBy(cashReports.date)
    .orderBy(desc(cashReports.date))
    .limit(1);
  const flowStart = anchor ? addDays(anchor.date, 1) : start;

  // Booking income comes from the payment ledger: sales on the sales day,
  // money in on the day it was collected (see src/lib/booking-payments.ts).
  const [
    sales,
    payments,
    nonCashByMode,
    bookingPaymentsByDay,
    prepaidByDay,
    overpayments,
    expenseRows,
    reportRows,
    withdrawalRows,
    advanceRows,
    openings,
    incomeRows,
    dutyRows,
  ] = await Promise.all([
    loadDailySales(start, endExclusive),
    loadDailyPayments(flowStart, endExclusive),
    loadDailyNonCashByMode(start, endExclusive),
    loadDailyBookingPayments(start, endExclusive),
    loadPrepaidSessions(start, endExclusive),
    loadOverpayments(start, endExclusive),
    db
      .select({
        date: expenses.spentOn,
        amount: expenses.amount,
        description: expenses.description,
        type: expenseTypes.name,
        mode: paymentModes.name,
      })
      .from(expenses)
      .innerJoin(expenseTypes, eq(expenses.expenseTypeId, expenseTypes.id))
      .leftJoin(paymentModes, eq(expenses.paymentModeId, paymentModes.id))
      .where(and(gte(expenses.spentOn, flowStart), lt(expenses.spentOn, endExclusive))),
    db
      .select({
        date: cashReports.date,
        amountReported: cashReports.amountReported,
        originalAmount: cashReports.originalAmount,
        editedAt: cashReports.editedAt,
        editReason: cashReports.editReason,
        editedByName: users.name,
        staffName: reportStaff.name,
        createdAt: cashReports.createdAt,
        notes: cashReports.notes,
      })
      .from(cashReports)
      .leftJoin(users, eq(cashReports.editedBy, users.id))
      .leftJoin(reportStaff, eq(cashReports.staffId, reportStaff.id))
      .where(and(gte(cashReports.date, flowStart), lt(cashReports.date, endExclusive))),
    db
      .select({ date: cashWithdrawals.date, amount: cashWithdrawals.amount })
      .from(cashWithdrawals)
      .where(and(gte(cashWithdrawals.date, flowStart), lt(cashWithdrawals.date, endExclusive))),
    db
      .select({ date: cashAdvances.date, type: cashAdvances.type, amount: cashAdvances.amount })
      .from(cashAdvances)
      .where(and(gte(cashAdvances.date, flowStart), lt(cashAdvances.date, endExclusive))),
    loadOpeningCash(`${flowStart.slice(0, 7)}-01`, `${endInclusive.slice(0, 7)}-01`),
    db
      .select({ date: cashIncome.date, amount: cashIncome.amount })
      .from(cashIncome)
      .where(and(gte(cashIncome.date, start), lt(cashIncome.date, endExclusive))),
    db
      .select({ date: dailyDuty.date, name: users.name, email: users.email })
      .from(dailyDuty)
      .innerJoin(users, eq(dailyDuty.userId, users.id))
      .where(and(gte(dailyDuty.date, start), lt(dailyDuty.date, endExclusive)))
      .orderBy(dailyDuty.createdAt),
  ]);

  const add = (map: Map<string, number>, date: string, amount: number) =>
    map.set(date, (map.get(date) ?? 0) + amount);

  const dailyExpenses = new Map<string, number>();
  const dailyExpenseItems = new Map<string, AuditExpenseItem[]>();
  const dailyCashExpenses = new Map<string, number>();
  const dailyWithdrawals = new Map<string, number>();
  const dailyAdvancesOut = new Map<string, number>();
  const dailyRepayments = new Map<string, number>();
  const dailyReported = new Map<string, number>();
  const dailyCashIncome = new Map<string, number>();
  const dailyOverpayments = new Map<string, AuditOverpayment[]>();
  const dailyOnDuty = new Map<string, string[]>();

  for (const row of dutyRows) {
    const names = dailyOnDuty.get(row.date) ?? [];
    names.push(row.name ?? row.email);
    dailyOnDuty.set(row.date, names);
  }

  for (const o of overpayments) {
    const list = dailyOverpayments.get(o.date) ?? [];
    list.push({ bookingId: o.bookingId, client: o.client, amount: o.amount });
    dailyOverpayments.set(o.date, list);
  }
  for (const row of expenseRows) {
    const amount = parseFloat(row.amount);
    add(dailyExpenses, row.date, amount);
    // Same rule as the monthly cash check: cash, or no payment mode recorded.
    const fromDrawer = row.mode === null || row.mode.toLowerCase() === 'cash';
    if (fromDrawer) add(dailyCashExpenses, row.date, amount);
    const items = dailyExpenseItems.get(row.date) ?? [];
    items.push({
      type: row.type,
      description: row.description,
      amount,
      fromDrawer,
      mode: row.mode,
    });
    dailyExpenseItems.set(row.date, items);
  }
  for (const row of incomeRows) add(dailyCashIncome, row.date, parseFloat(row.amount));
  for (const row of withdrawalRows) add(dailyWithdrawals, row.date, parseFloat(row.amount));
  for (const row of advanceRows) {
    if (row.type === 'repayment') add(dailyRepayments, row.date, parseFloat(row.amount));
    else add(dailyAdvancesOut, row.date, parseFloat(row.amount));
  }
  const cashOut = (date: string) =>
    (dailyCashExpenses.get(date) ?? 0) +
    (dailyWithdrawals.get(date) ?? 0) +
    (dailyAdvancesOut.get(date) ?? 0);
  const dailyEodEdit = new Map<string, AuditEodEdit>();
  const dailyEodFilings = new Map<string, AuditEodFiling[]>();
  for (const row of reportRows) {
    add(dailyReported, row.date, parseFloat(row.amountReported));
    const filings = dailyEodFilings.get(row.date) ?? [];
    filings.push({
      staffName: row.staffName,
      filedAt: row.createdAt.toISOString(),
      notes: row.notes,
    });
    dailyEodFilings.set(row.date, filings);
    if (row.editedAt) {
      dailyEodEdit.set(row.date, {
        originalAmount: row.originalAmount === null ? null : parseFloat(row.originalAmount),
        editedBy: row.editedByName,
        editedAt: row.editedAt.toISOString(),
        reason: row.editReason,
      });
    }
  }

  const dates: string[] = [];
  for (let date = flowStart; date <= endInclusive; date = addDays(date, 1)) dates.push(date);

  const drawer = expectedDrawerCash(
    dates.map((date) => ({
      date,
      netCash: (payments.get(date)?.cash ?? 0) + (dailyRepayments.get(date) ?? 0) - cashOut(date),
      reported: dailyReported.get(date) ?? null,
    })),
    anchor ? parseFloat(anchor.amount) : null,
    new Map(
      [...openings]
        .filter(([month]) => isOpeningCashTracked(month.slice(0, 7)))
        .map(([month, o]) => [month, o.amount]),
    ),
  );

  const days: Omit<AuditDay, 'dayNumber' | 'inMonth'>[] = [];
  dates.forEach((date, i) => {
    if (date < start) return;
    const reported = dailyReported.get(date) ?? null;
    const { start: startCash, expected } = drawer[i] ?? { start: null, expected: null };
    const lines = withPrepaidSessions(
      bookingPaymentsByDay.get(date) ?? [],
      prepaidByDay.get(date) ?? [],
    );
    days.push({
      date,
      income: sales.get(date) ?? 0,
      received: payments.get(date)?.total ?? 0,
      heldForLater: round2(
        lines.filter((b) => b.sessionDate > date).reduce((sum, b) => sum + b.amount, 0),
      ),
      fromEarlier: round2(
        lines
          .filter((b) => b.sessionDate === date)
          .reduce((sum, b) => sum + b.counted - b.amount, 0),
      ),
      cash: payments.get(date)?.cash ?? 0,
      nonCash: round2((payments.get(date)?.total ?? 0) - (payments.get(date)?.cash ?? 0)),
      nonCashByMode: nonCashByMode.get(date) ?? [],
      expenses: dailyExpenses.get(date) ?? 0,
      expenseItems: dailyExpenseItems.get(date) ?? [],
      cashExpenses: round2(dailyCashExpenses.get(date) ?? 0),
      withdrawals: round2(dailyWithdrawals.get(date) ?? 0),
      advancesOut: round2(dailyAdvancesOut.get(date) ?? 0),
      repayments: dailyRepayments.get(date) ?? 0,
      overpayments: dailyOverpayments.get(date) ?? [],
      bookingPayments: lines.map(({ date: _, ...b }) => b),
      startCash,
      expectedCash: expected,
      reported,
      cashIncomeRecorded: round2(dailyCashIncome.get(date) ?? 0),
      eodEdit: dailyEodEdit.get(date) ?? null,
      eodFilings: dailyEodFilings.get(date) ?? [],
      onDuty: dailyOnDuty.get(date) ?? [],
      variance: reported === null || expected === null ? null : round2(reported - expected),
    });
  });
  return days;
}

/** Opening cash rows for months whose 1st falls in [fromMonth, toMonth], keyed by month. */
export async function loadOpeningCash(
  fromMonth: string,
  toMonth: string,
): Promise<Map<string, OpeningCash>> {
  const rows = await db
    .select({
      month: monthlyOpeningCash.month,
      amount: monthlyOpeningCash.amount,
      notes: monthlyOpeningCash.notes,
      updatedAt: monthlyOpeningCash.updatedAt,
      setByName: users.name,
    })
    .from(monthlyOpeningCash)
    .leftJoin(users, eq(monthlyOpeningCash.setBy, users.id))
    .where(and(gte(monthlyOpeningCash.month, fromMonth), lte(monthlyOpeningCash.month, toMonth)));

  return new Map(
    rows.map((r) => [
      r.month,
      {
        amount: parseFloat(r.amount),
        notes: r.notes,
        setByName: r.setByName,
        updatedAt: r.updatedAt.toISOString(),
      },
    ]),
  );
}
