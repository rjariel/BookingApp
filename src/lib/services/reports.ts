'use server';

// Every exported function here is a Server Action, callable from the browser,
// so each one must gate on requireModule() itself. Internal helpers stay
// unexported so they aren't exposed as endpoints.

import { and, desc, eq, gte, ilike, isNull, lt, lte, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { auth } from '@/auth';
import { db } from '@/db';
import {
  bookingPayments,
  bookings,
  cashAdvances,
  cashEditRequests,
  cashIncome,
  cashReports,
  cashWithdrawals,
  employeeProfiles,
  expenses,
  expenseTypes,
  monthlyOpeningCash,
  packages,
  paymentModes,
  users,
} from '@/db/schema';
import {
  type AuditSummary,
  checkOpeningCash,
  EMPTY_CASH_FLOWS,
  expectedClosingCash,
  expectedDrawerCash,
  isOpeningCashTracked,
  type MonthCashFlows,
  type OpeningCheck,
  summarizeAuditDays,
} from '@/lib/audit';
import {
  type DayBookingPayment,
  loadDailyBookingPayments,
  loadDailyNonCashByMode,
  loadDailyPayments,
  loadDailyPaymentsByMode,
  loadDailySales,
  loadOverpayments,
  loadPrepaidSessions,
  salesDay,
} from '@/lib/booking-payments';
import { requireModule } from '@/lib/permissions';
import { PH_TIMEZONE, phDateStr } from '@/lib/timezone';

export interface ReportSummary {
  income: number;
  expenses: number;
  salaries: number;
  netProfit: number;
  forecastedIncome: number;
}

export interface PackageTally {
  packageId: string;
  packageName: string;
  count: number;
  revenue: number;
}

export interface DailyTrend {
  date: string;
  income: number;
  expenses: number;
}

/** First day of the month and of the next one, as PH calendar dates. */
function monthDayBounds(year: number, month: number): { start: string; end: string } {
  const next = month === 12 ? { y: year + 1, m: 1 } : { y: year, m: month + 1 };
  return {
    start: `${year}-${String(month).padStart(2, '0')}-01`,
    end: `${next.y}-${String(next.m).padStart(2, '0')}-01`,
  };
}

/**
 * Total booking sales for a month, each payment on its sales day: an advance
 * payment counts in the month of its session, not the month it was paid.
 * Includes deposits on bookings later cancelled, no-show or rebooked
 * (deposits are non-refundable).
 */
async function getMonthlyIncome(year: number, month: number): Promise<number> {
  const { start, end } = monthDayBounds(year, month);
  const days = await loadDailySales(start, end);
  let total = 0;
  for (const amount of days.values()) total += amount;
  return Math.round(total * 100) / 100;
}

/**
 * Get total expenses (expenses + cash withdrawals) for a given month.
 */
async function getMonthlyExpenses(year: number, month: number): Promise<number> {
  const startDate = new Date(year, month - 1, 1);
  const endDate = new Date(year, month, 1);

  const expensesResult = await db
    .select({
      total: sql<string>`COALESCE(SUM(${expenses.amount}), 0)`.mapWith(Number),
    })
    .from(expenses)
    .where(and(gte(expenses.createdAt, startDate), lt(expenses.createdAt, endDate)));

  const startDateStr = startDate.toISOString().split('T')[0] ?? '';
  const endDateStr = endDate.toISOString().split('T')[0] ?? '';

  const withdrawalsResult = await db
    .select({
      total: sql<string>`COALESCE(SUM(${cashWithdrawals.amount}), 0)`.mapWith(Number),
    })
    .from(cashWithdrawals)
    .where(and(gte(cashWithdrawals.date, startDateStr), lt(cashWithdrawals.date, endDateStr)));

  return (expensesResult[0]?.total ?? 0) + (withdrawalsResult[0]?.total ?? 0);
}

/**
 * Calculate total salary costs for the month based on employee profiles.
 * Only counts active employees (those with salary set).
 */
async function getMonthlySalaries(_year: number, _month: number): Promise<number> {
  const employees = await db
    .select()
    .from(employeeProfiles)
    .where(sql`${employeeProfiles.salary} IS NOT NULL`);

  let totalSalary = 0;

  for (const emp of employees) {
    if (!emp.salary) continue;

    const salary = parseFloat(emp.salary.toString());

    if (emp.salaryType === 'monthly') {
      totalSalary += salary;
    } else if (emp.salaryType === 'daily') {
      // Assume 20 working days per month
      totalSalary += salary * 20;
    } else if (emp.salaryType === 'hourly') {
      // Assume 8 hours/day, 20 days/month = 160 hours
      totalSalary += salary * 160;
    }
  }

  return totalSalary;
}

/**
 * Package sales for the month, by package, each payment on its sales day like
 * the rest of the report: an advance booking's deposit lands in the month of
 * its session, not the month it was paid. Revenue includes add-ons, as before
 * (`amount_paid` did). No booking-status filter: deposits are non-refundable,
 * so the breakdown sums to the month's income. `count` is the bookings with
 * sales this month; a balance paid in a later month than the session counts
 * the booking in both.
 */
export async function getPackagesTally(year: number, month: number): Promise<PackageTally[]> {
  await requireModule('cashflow');

  const { start, end } = monthDayBounds(year, month);

  // Net money per booking this month (a payment and its correction cancel out)
  const perBooking = db.$with('per_booking').as(
    db
      .select({
        bookingId: bookingPayments.bookingId,
        paid: sql<string>`SUM(${bookingPayments.amount})`.as('paid'),
      })
      .from(bookingPayments)
      .innerJoin(bookings, eq(bookingPayments.bookingId, bookings.id))
      .where(
        and(
          lt(bookingPayments.paidAt, new Date(`${end}T00:00:00+08:00`)),
          sql`${salesDay} >= ${start}`,
          sql`${salesDay} < ${end}`,
        ),
      )
      .groupBy(bookingPayments.bookingId),
  );

  const result = await db
    .with(perBooking)
    .select({
      packageId: bookings.packageId,
      packageName: packages.name,
      count: sql<number>`COUNT(*)`,
      revenue: sql<string>`COALESCE(SUM(${perBooking.paid}), 0)`.mapWith(Number),
    })
    .from(perBooking)
    .innerJoin(bookings, eq(bookings.id, perBooking.bookingId))
    .innerJoin(packages, eq(bookings.packageId, packages.id))
    .where(sql`ABS(${perBooking.paid}) >= 0.005`)
    .groupBy(bookings.packageId, packages.name);

  return result.map((r) => ({
    packageId: r.packageId,
    packageName: r.packageName,
    count: Number(r.count),
    revenue: Math.round(r.revenue * 100) / 100,
  }));
}

/**
 * Get daily income/expense trends for the month (for charting).
 */
export async function getMonthlyTrend(year: number, month: number): Promise<DailyTrend[]> {
  await requireModule('cashflow');

  const startDate = new Date(year, month - 1, 1);
  const endDate = new Date(year, month, 1);

  // Daily sales, an advance payment on its session day
  const { start, end } = monthDayBounds(year, month);
  const incomeByDay = Array.from(await loadDailySales(start, end), ([date, total]) => ({
    date,
    total,
  }));

  // Daily expenses
  const expensesByDay = await db
    .select({
      date: sql<string>`${expenses.createdAt}::date`,
      total: sql<string>`COALESCE(SUM(${expenses.amount}), 0)`.mapWith(Number),
    })
    .from(expenses)
    .where(and(gte(expenses.createdAt, startDate), lt(expenses.createdAt, endDate)))
    .groupBy(sql`${expenses.createdAt}::date`);

  // Merge by date
  const trendMap = new Map<string, { income: number; expenses: number }>();

  incomeByDay.forEach((row) => {
    const entry = trendMap.get(row.date) ?? { income: 0, expenses: 0 };
    entry.income = row.total;
    trendMap.set(row.date, entry);
  });

  expensesByDay.forEach((row) => {
    const entry = trendMap.get(row.date) ?? { income: 0, expenses: 0 };
    entry.expenses = row.total;
    trendMap.set(row.date, entry);
  });

  const trend = Array.from(trendMap.entries())
    .map(([date, values]) => ({
      date,
      income: values.income,
      expenses: values.expenses,
    }))
    .sort((a, b) => a.date.localeCompare(b.date));

  return trend;
}

export interface DailyIncome {
  /** "YYYY-MM-DD", PH calendar. */
  date: string;
  /** Gross: sales counted that day (the Audit page's Total paid). */
  gross: number;
  /** Expenses dated that day (every Expenses-module entry, any method). */
  expenses: number;
  /** Net: gross − expenses (the Audit page's Net sales). */
  net: number;
}

/**
 * Gross and net income per day for the month, on the same basis as the Audit
 * page: gross is booking sales on the sales day (an advance payment counts on
 * the session day), expenses follow their spent-on date, net = gross −
 * expenses. Withdrawals and staff advances move drawer cash but aren't
 * expenses, so they're left out, as on the Audit page. Only days with sales
 * or expenses are listed.
 */
export async function getDailyIncome(year: number, month: number): Promise<DailyIncome[]> {
  await requireModule('cashflow');

  const { start, end } = monthDayBounds(year, month);
  const [sales, expenseRows] = await Promise.all([
    loadDailySales(start, end),
    db
      .select({
        date: expenses.spentOn,
        total: sql<string>`COALESCE(SUM(${expenses.amount}), 0)`,
      })
      .from(expenses)
      .where(and(gte(expenses.spentOn, start), lt(expenses.spentOn, end)))
      .groupBy(expenses.spentOn),
  ]);

  const days = new Map<string, { gross: number; expenses: number }>();
  for (const [date, gross] of sales) days.set(date, { gross, expenses: 0 });
  for (const row of expenseRows) {
    const entry = days.get(row.date) ?? { gross: 0, expenses: 0 };
    entry.expenses = round2(parseFloat(row.total));
    days.set(row.date, entry);
  }

  return Array.from(days, ([date, d]) => ({
    date,
    gross: d.gross,
    expenses: d.expenses,
    net: round2(d.gross - d.expenses),
  }))
    .filter((d) => Math.abs(d.gross) >= 0.005 || Math.abs(d.expenses) >= 0.005)
    .sort((a, b) => a.date.localeCompare(b.date));
}

export interface DailyModeTally {
  /** "YYYY-MM-DD", PH calendar: the day the money was collected. */
  date: string;
  /** Per payment method: number of payments and net amount collected. */
  modes: Record<string, { count: number; amount: number }>;
  count: number;
  amount: number;
}

/**
 * Booking payments per day by mode of payment for the month, on the day the
 * money was collected (like the Audit page's Cash / Non-cash received, not
 * the sales day). `modes` lists every method used in the month, largest
 * month total first.
 */
export async function getDailyPaymentModeTally(
  year: number,
  month: number,
): Promise<{ modes: string[]; days: DailyModeTally[] }> {
  await requireModule('cashflow');

  const { start, end } = monthDayBounds(year, month);
  const rows = await loadDailyPaymentsByMode(start, end);

  const modeTotals = new Map<string, number>();
  const days = new Map<string, DailyModeTally>();
  for (const r of rows) {
    modeTotals.set(r.mode, (modeTotals.get(r.mode) ?? 0) + r.amount);
    const day = days.get(r.date) ?? { date: r.date, modes: {}, count: 0, amount: 0 };
    day.modes[r.mode] = { count: r.count, amount: r.amount };
    day.count += r.count;
    day.amount = round2(day.amount + r.amount);
    days.set(r.date, day);
  }

  return {
    modes: Array.from(modeTotals)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([mode]) => mode),
    days: Array.from(days.values()).sort((a, b) => a.date.localeCompare(b.date)),
  };
}

/**
 * Calculate forecasted month-end income based on daily average.
 */
async function getMonthlyForecast(year: number, month: number): Promise<number> {
  const income = await getMonthlyIncome(year, month);
  const today = new Date();

  // Only forecast if we're in the current month
  if (today.getMonth() !== month - 1 || today.getFullYear() !== year) {
    return income;
  }

  const daysElapsed = today.getDate();
  const daysInMonth = new Date(year, month, 0).getDate();
  const daysRemaining = daysInMonth - daysElapsed;

  if (daysElapsed === 0) return 0;

  const dailyAverage = income / daysElapsed;
  const forecasted = income + dailyAverage * daysRemaining;

  return Math.round(forecasted * 100) / 100;
}

/**
 * Get complete monthly report summary.
 */
export async function getMonthlyReport(year: number, month: number): Promise<ReportSummary> {
  await requireModule('cashflow');

  const [income, monthlyExpenses, salaries] = await Promise.all([
    getMonthlyIncome(year, month),
    getMonthlyExpenses(year, month),
    getMonthlySalaries(year, month),
  ]);

  const expensesPlusSalaries = monthlyExpenses + salaries;
  const netProfit = income - expensesPlusSalaries;
  const forecastedIncome = await getMonthlyForecast(year, month);

  return {
    income,
    expenses: expensesPlusSalaries,
    salaries,
    netProfit,
    forecastedIncome,
  };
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

export interface AuditExpenseItem {
  type: string;
  description: string | null;
  amount: number;
  /** Paid from the drawer (cash, or no payment mode recorded). */
  fromDrawer: boolean;
  /** Payment mode name, or null when none was recorded. */
  mode: string | null;
}

/** A booking where more was collected than its total (e.g. a tip). */
export interface AuditOverpayment {
  bookingId: string;
  client: string;
  amount: number;
}

export interface AuditDay {
  date: string;
  dayNumber: number;
  inMonth: boolean;
  /** Sales counted that day (Total paid): an advance payment counts on its session day. */
  income: number;
  /** Money collected that day, every method (`cash` + `nonCash`). */
  received: number;
  /** Part of `received` collected for sessions on later days (not in today's sales). */
  heldForLater: number;
  /** Part of `income` paid on earlier days for today's sessions. */
  fromEarlier: number;
  /** Part of `received` paid in cash (into the drawer); GCash etc. excluded. */
  cash: number;
  /** Part of `received` paid by GCash, bank transfer and other non-cash methods. */
  nonCash: number;
  /** `nonCash` split by payment method, largest first. */
  nonCashByMode: { mode: string; amount: number }[];
  expenses: number;
  expenseItems: AuditExpenseItem[];
  /** Expenses paid from the drawer (cash, or no payment mode recorded). */
  cashExpenses: number;
  /** Cash withdrawals taken from the drawer (e.g. owners taking cash out). */
  withdrawals: number;
  /** Staff cash advances paid out of the drawer. */
  advancesOut: number;
  /** Staff advance repayments put back into the drawer. */
  repayments: number;
  /** Bookings paid that day where the amount collected exceeds the total. */
  overpayments: AuditOverpayment[];
  /**
   * Each booking paid that day, plus sessions that day paid before; their
   * `counted` amounts sum to `income`.
   */
  bookingPayments: Omit<DayBookingPayment, 'date'>[];
  /** Cash in the drawer at the start of the day (previous EOD or opening count). */
  startCash: number | null;
  /** Cash the drawer should hold at the end of the day. */
  expectedCash: number | null;
  reported: number | null;
  /** Cash income staff logged on Cash Flow for this day (a manual tally, separate from `cash`). */
  cashIncomeRecorded: number;
  /** Set when an admin corrected (or filed) this day's EOD on the Audit page. */
  eodEdit: AuditEodEdit | null;
  /** A change to this day's saved EOD waiting in Finance → Approvals (not in any total yet). */
  eodPending: AuditEodPending | null;
  /** Who filed the day's EOD report(s), when, and their notes (display only). */
  eodFilings: AuditEodFiling[];
  /** Reported EOD − expected drawer cash. */
  variance: number | null;
}

export interface AuditEodFiling {
  staffName: string | null;
  /** ISO timestamp of the first save. */
  filedAt: string;
  notes: string | null;
}

export interface AuditEodPending {
  requestedBy: string | null;
  /** Proposed EOD amount. */
  amount: number;
  reason: string;
}

export interface AuditEodEdit {
  /** What staff first reported; null when the admin filed the EOD themselves. */
  originalAmount: number | null;
  editedBy: string | null;
  /** ISO timestamp. */
  editedAt: string | null;
  reason: string | null;
}

/** Physical cash counted in the studio at the start of a month. */
export interface OpeningCash {
  amount: number;
  notes: string | null;
  setByName: string | null;
  updatedAt: string;
}

/** Physical-cash picture for one month: the count, its check, and the month's cash movement. */
export interface MonthCash {
  /** False for months before opening-cash tracking began (left as-is). */
  tracked: boolean;
  /** null when no opening cash has been recorded for this month yet. */
  opening: OpeningCash | null;
  /** This month's count vs. what last month's records say should be there. */
  check: OpeningCheck;
  /** Cash in/out of the studio during this month (to date, for the current month). */
  flows: MonthCashFlows;
  /** Opening + this month's net cash movement; null without an opening count. */
  expectedClosing: number | null;
}

export interface MonthlyAuditCalendar {
  year: number;
  month: number;
  cash: MonthCash;
  monthLabel: string;
  /** Today as "YYYY-MM-DD" in PH time, for day statuses on the client. */
  today: string;
  weeks: AuditDay[][];
  totals: AuditSummary;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * Add (or subtract) whole days to a "YYYY-MM-DD" calendar date, via
 * Date.UTC/getUTC* so it's independent of the server's local timezone.
 */
function addDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const utc = new Date(Date.UTC(y ?? 0, (m ?? 1) - 1, (d ?? 1) + days));
  return utc.toISOString().slice(0, 10);
}

/** Monday (PH calendar) of the week containing the given "YYYY-MM-DD" date. */
function weekStartOf(dateStr: string): string {
  // Pure calendar-date math via Date.UTC + getUTCDay — deliberately avoids
  // the server's local timezone (Date#getDay would be correct in local dev,
  // where Node happens to run in Asia/Manila, but wrong on Vercel, which
  // runs serverless functions in UTC).
  const [y, m, day] = dateStr.split('-').map(Number);
  const utc = new Date(Date.UTC(y ?? 0, (m ?? 1) - 1, day ?? 1));
  const dow = utc.getUTCDay(); // 0=Sun..6=Sat
  const diffToMonday = dow === 0 ? 6 : dow - 1;
  return addDays(dateStr, -diffToMonday);
}

/** Sunday (PH calendar) of the week containing the given "YYYY-MM-DD" date. */
function weekEndOf(dateStr: string): string {
  return addDays(weekStartOf(dateStr), 6);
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
async function loadAuditDays(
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
  // Pending EOD corrections, shown in the day so nobody files the same one twice.
  const pendingRows = await db
    .select({
      date: cashReports.date,
      newValues: cashEditRequests.newValues,
      reason: cashEditRequests.reason,
      requestedBy: users.name,
    })
    .from(cashEditRequests)
    .innerJoin(cashReports, eq(cashEditRequests.entityId, cashReports.id))
    .leftJoin(users, eq(cashEditRequests.requestedBy, users.id))
    .where(
      and(
        eq(cashEditRequests.entityType, 'cash_report'),
        eq(cashEditRequests.status, 'pending'),
        gte(cashReports.date, flowStart),
        lt(cashReports.date, endExclusive),
      ),
    );
  const dailyEodPending = new Map<string, AuditEodPending>();
  for (const row of pendingRows) {
    dailyEodPending.set(row.date, {
      requestedBy: row.requestedBy,
      amount: parseFloat(row.newValues.amount ?? '0'),
      reason: row.reason,
    });
  }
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
      eodPending: dailyEodPending.get(date) ?? null,
      eodFilings: dailyEodFilings.get(date) ?? [],
      variance: reported === null || expected === null ? null : round2(reported - expected),
    });
  });
  return days;
}

/** Opening cash rows for months whose 1st falls in [fromMonth, toMonth], keyed by month. */
async function loadOpeningCash(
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

/**
 * Physical cash movement per month for dates in [start, endInclusive], keyed
 * by the month's 1st ("YYYY-MM-01"). Cash in is booking payments made in cash,
 * from the payment ledger — the same source as the daily drawer check, so
 * the month and the days agree;
 * expenses count only when paid in cash (or with no payment mode recorded —
 * assumed cash); GCash and other non-cash expenses never touch the drawer.
 */
async function loadCashFlows(
  start: string,
  endInclusive: string,
): Promise<Map<string, MonthCashFlows>> {
  const end = addDays(endInclusive, 1);
  const monthOf = (col: unknown) => sql<string>`to_char(${col}, 'YYYY-MM-01')`;

  const [payments, expenseRows, withdrawalRows, advanceRows] = await Promise.all([
    loadDailyPayments(start, end),
    db
      .select({ month: monthOf(expenses.spentOn), total: sql<string>`sum(${expenses.amount})` })
      .from(expenses)
      .leftJoin(paymentModes, eq(expenses.paymentModeId, paymentModes.id))
      .where(
        and(
          gte(expenses.spentOn, start),
          lt(expenses.spentOn, end),
          or(isNull(expenses.paymentModeId), ilike(paymentModes.name, 'cash')),
        ),
      )
      .groupBy(sql`1`),
    db
      .select({
        month: monthOf(cashWithdrawals.date),
        total: sql<string>`sum(${cashWithdrawals.amount})`,
      })
      .from(cashWithdrawals)
      .where(and(gte(cashWithdrawals.date, start), lt(cashWithdrawals.date, end)))
      .groupBy(sql`1`),
    db
      .select({
        month: monthOf(cashAdvances.date),
        type: cashAdvances.type,
        total: sql<string>`sum(${cashAdvances.amount})`,
      })
      .from(cashAdvances)
      .where(and(gte(cashAdvances.date, start), lt(cashAdvances.date, end)))
      .groupBy(sql`1`, cashAdvances.type),
  ]);

  const flows = new Map<string, MonthCashFlows>();
  const add = (month: string, key: keyof MonthCashFlows, total: string) => {
    const f = flows.get(month) ?? { ...EMPTY_CASH_FLOWS };
    f[key] += parseFloat(total);
    flows.set(month, f);
  };
  for (const [date, p] of payments) add(`${date.slice(0, 7)}-01`, 'cashIn', String(p.cash));
  for (const r of expenseRows) add(r.month, 'cashExpenses', r.total);
  for (const r of withdrawalRows) add(r.month, 'withdrawals', r.total);
  for (const r of advanceRows) {
    add(r.month, r.type === 'repayment' ? 'repayments' : 'advancesOut', r.total);
  }
  return flows;
}

/** "YYYY-MM-01" of the month before the given "YYYY-MM-01". */
function prevMonthStart(monthStart: string): string {
  return `${addDays(monthStart, -1).slice(0, 7)}-01`;
}

/**
 * Expected cash ("should be in the studio now") is admin-only, like expected
 * EOD on the daily view: staff count the drawer blind, so it isn't sent to them.
 */
function forViewer(cash: MonthCash, isAdmin: boolean): MonthCash {
  return isAdmin ? cash : { ...cash, expectedClosing: null };
}

/** Assemble a month's physical-cash picture from loaded openings and flows. */
function monthCash(
  monthStart: string,
  openings: Map<string, OpeningCash>,
  flows: Map<string, MonthCashFlows>,
): MonthCash {
  const tracked = isOpeningCashTracked(monthStart.slice(0, 7));
  const opening = tracked ? (openings.get(monthStart) ?? null) : null;
  const monthFlows = flows.get(monthStart) ?? EMPTY_CASH_FLOWS;
  const prev = prevMonthStart(monthStart);
  const prevTracked = isOpeningCashTracked(prev.slice(0, 7));
  return {
    tracked,
    opening,
    check: checkOpeningCash(
      opening?.amount ?? null,
      prevTracked ? (openings.get(prev)?.amount ?? null) : null,
      flows.get(prev) ?? EMPTY_CASH_FLOWS,
    ),
    flows: monthFlows,
    expectedClosing: expectedClosingCash(opening?.amount ?? null, monthFlows),
  };
}

function monthBounds(year: number, month: number) {
  const monthStart = `${year}-${pad2(month)}-01`;
  const nextMonthStart = month === 12 ? `${year + 1}-01-01` : `${year}-${pad2(month + 1)}-01`;
  return { monthStart, lastOfMonth: addDays(nextMonthStart, -1) };
}

function monthLabelOf(monthStart: string): string {
  return new Intl.DateTimeFormat('en-PH', {
    timeZone: PH_TIMEZONE,
    month: 'long',
    year: 'numeric',
  }).format(new Date(`${monthStart}T12:00:00+08:00`));
}

/**
 * Full-month calendar (Monday–Sunday rows, PH time) audit view. Padding
 * days from the adjacent month fill out the first/last week (marked
 * `inMonth: false`, but with real figures) so each row is a complete
 * Mon–Sun week — the weekly view totals those rows. `totals` only counts
 * days within the selected month.
 */
export async function getMonthlyAuditCalendar(
  year: number,
  month: number,
): Promise<MonthlyAuditCalendar> {
  await requireModule('cashflow');
  // Expected drawer cash is admin-only: staff count the drawer blind, so the
  // figure isn't sent to their browser at all (only the resulting flag).
  const isAdmin = (await auth())?.user?.role === 'admin';

  const { monthStart, lastOfMonth } = monthBounds(year, month);
  const gridStart = weekStartOf(monthStart);
  const gridEnd = weekEndOf(lastOfMonth);
  const prev = prevMonthStart(monthStart);
  const [days, openingRows, flows] = await Promise.all([
    loadAuditDays(gridStart, gridEnd),
    loadOpeningCash(prev, monthStart),
    loadCashFlows(prev, lastOfMonth),
  ]);

  const weeks: AuditDay[][] = [];
  for (let i = 0; i < days.length; i += 7) {
    weeks.push(
      days.slice(i, i + 7).map((d) => ({
        ...d,
        ...(!isAdmin && { startCash: null, expectedCash: null }),
        dayNumber: Number(d.date.slice(8, 10)),
        inMonth: d.date >= monthStart && d.date <= lastOfMonth,
      })),
    );
  }

  const monthDays = weeks.flat().filter((d) => d.inMonth);

  return {
    year,
    month,
    monthLabel: monthLabelOf(monthStart),
    cash: forViewer(monthCash(monthStart, openingRows, flows), isAdmin),
    today: phDateStr(),
    weeks,
    totals: summarizeAuditDays(monthDays, phDateStr()),
  };
}

export interface AuditMonthSummary {
  year: number;
  month: number;
  monthLabel: string;
  cash: MonthCash;
  summary: AuditSummary;
}

/**
 * One audit summary per month for the last `count` months (current month
 * first), for the Audit page's monthly view. One query per table over the
 * whole range.
 */
export async function getAuditMonthSummaries(count = 12): Promise<AuditMonthSummary[]> {
  await requireModule('cashflow');
  const isAdmin = (await auth())?.user?.role === 'admin';

  const today = phDateStr();
  const [cy, cm] = today.split('-').map(Number) as [number, number];
  const months = Array.from({ length: count }, (_, i) => {
    const idx = cy * 12 + (cm - 1) - i;
    return { year: Math.floor(idx / 12), month: (idx % 12) + 1 };
  });

  const oldest = months[months.length - 1] ?? { year: cy, month: cm };
  const rangeStart = monthBounds(oldest.year, oldest.month).monthStart;
  const rangeEnd = monthBounds(cy, cm).lastOfMonth;
  const [days, openingRows, flows] = await Promise.all([
    loadAuditDays(rangeStart, rangeEnd),
    loadOpeningCash(prevMonthStart(rangeStart), monthBounds(cy, cm).monthStart),
    loadCashFlows(prevMonthStart(rangeStart), rangeEnd),
  ]);

  return months.map(({ year, month }) => {
    const prefix = `${year}-${pad2(month)}-`;
    const { monthStart } = monthBounds(year, month);
    return {
      year,
      month,
      monthLabel: monthLabelOf(monthStart),
      cash: forViewer(monthCash(monthStart, openingRows, flows), isAdmin),
      summary: summarizeAuditDays(
        days.filter((d) => d.date.startsWith(prefix)),
        today,
      ),
    };
  });
}
