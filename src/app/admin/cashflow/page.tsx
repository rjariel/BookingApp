import { and, desc, eq, gte, isNotNull, ne, sql } from 'drizzle-orm';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { auth } from '@/auth';
import { db } from '@/db';
import {
  activityLog,
  cashAdvances,
  cashEditRequests,
  cashIncome,
  cashReports,
  cashWithdrawals,
  expenses,
  storeSettings,
  users,
} from '@/db/schema';
import { loadDailyPayments } from '@/lib/booking-payments';
import {
  CASH_EDIT_FIELD_LABELS,
  CASH_EDIT_KIND_LABELS,
  type CashEditKind,
  type CashEditValues,
  diffCashEdit,
  normalizeAmount,
} from '@/lib/cash-edits';
import { requireModule } from '@/lib/permissions';
import { PH_TIMEZONE, phDateStr } from '@/lib/timezone';
import CashAdvanceForm from './_components/CashAdvanceForm';
import CashReportForm from './_components/CashReportForm';
import EditEntryDialog from './_components/EditEntryDialog';
import IncomeForm from './_components/IncomeForm';
import OpeningBalanceForm from './_components/OpeningBalanceForm';
import ReviewEditButtons from './_components/ReviewEditButtons';
import WithdrawalForm from './_components/WithdrawalForm';
import { listIncomeSources } from './actions';

export const metadata = { title: 'Cash Flow' };

const fmt = (v: string | number | null) =>
  `₱${parseFloat(String(v ?? 0)).toLocaleString('en-PH', { minimumFractionDigits: 2 })}`;

// Marks a figure as computed automatically from booking data, as opposed to
// manually entered/self-reported by staff — see the legend above each table.
function AutoIcon({ className = '' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      className={`inline-block h-3 w-3 text-amber-500 dark:text-amber-400 ${className}`}
      aria-hidden="true"
    >
      <title>Automated</title>
      <path d="M13 2 4 14h6l-1 8 9-12h-6l1-8z" />
    </svg>
  );
}

function varianceBadge(variance: number) {
  if (Math.abs(variance) < 0.01) {
    return (
      <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-600 dark:bg-emerald-950/30 dark:text-emerald-400">
        ✓ match
      </span>
    );
  }
  const isOver = variance > 0;
  return (
    <span
      className={`rounded-full px-2 py-0.5 text-xs font-medium ${
        isOver
          ? 'bg-blue-50 text-blue-600 dark:bg-blue-950/30 dark:text-blue-400'
          : 'bg-red-50 text-red-600 dark:bg-red-950/30 dark:text-red-400'
      }`}
    >
      {isOver ? '+' : ''}
      {fmt(variance)}
    </span>
  );
}

export default async function CashFlowPage() {
  await requireModule('cashflow');
  const session = await auth();
  if (!session?.user?.id) redirect('/admin');

  const isAdmin = session.user.role === 'admin';
  const userId = session.user.id;

  // Today's date string (YYYY-MM-DD) in PH time — matches `spentOn`/`date` columns
  const today = phDateStr();

  if (isAdmin) {
    return <AdminView today={today} actorId={userId} />;
  }
  return (
    <StaffView
      today={today}
      staffId={userId}
      staffName={session.user.name ?? session.user.email ?? 'You'}
    />
  );
}

// ── Admin View ─────────────────────────────────────────────────────────
async function AdminView({ today }: { today: string; actorId: string }) {
  // Every query on this page is independent of the others (only the three
  // all-time totals wait for the opening-balance date), so they all run in one
  // parallel batch. Run one after another, each is a full DB round trip.
  const tomorrow = phDateStr(new Date(new Date(`${today}T00:00:00+08:00`).getTime() + 86_400_000));
  const sixtyDaysAgo = new Date(Date.now() - 60 * 86_400_000);

  const [
    studioTotals,
    [todayIncomeRow],
    [todayExpRow],
    dailyTotals,
    dailyReportRows,
    dailyExpenseRows,
    reports,
    dailyRevenue,
    withdrawals,
    incomeEntries,
    activeStaff,
    advanceRows,
    incomeSources,
    pendingEdits,
  ] = await Promise.all([
    // 1. Studio totals: a real opening balance (if set) + cash in/expenses/
    // withdrawals from that date forward — not assumed ₱0 at the start of time.
    db
      .select({
        openingBalance: storeSettings.openingBalance,
        openingBalanceDate: storeSettings.openingBalanceDate,
      })
      .from(storeSettings)
      .limit(1)
      .then(async ([settingsRow]) => {
        const openingBalanceDate = settingsRow?.openingBalanceDate ?? null;
        const [[incomeRow], [expenseRow], [withdrawalRow]] = await Promise.all([
          db
            .select({ total: sql<string>`coalesce(sum(amount), 0)` })
            .from(cashIncome)
            .where(openingBalanceDate ? gte(cashIncome.date, openingBalanceDate) : undefined),
          db
            .select({ total: sql<string>`coalesce(sum(amount), 0)` })
            .from(expenses)
            .where(openingBalanceDate ? gte(expenses.spentOn, openingBalanceDate) : undefined),
          db
            .select({ total: sql<string>`coalesce(sum(amount), 0)` })
            .from(cashWithdrawals)
            .where(openingBalanceDate ? gte(cashWithdrawals.date, openingBalanceDate) : undefined),
        ]);
        return {
          openingBalanceRaw: settingsRow?.openingBalance ?? '0',
          openingBalance: parseFloat(settingsRow?.openingBalance ?? '0'),
          openingBalanceDate,
          totalIn: parseFloat(incomeRow?.total ?? '0'),
          totalExpenses: parseFloat(expenseRow?.total ?? '0'),
          totalWithdrawn: parseFloat(withdrawalRow?.total ?? '0'),
        };
      }),
    // 2. Today's numbers
    db
      .select({ total: sql<string>`coalesce(sum(amount), 0)` })
      .from(cashIncome)
      .where(eq(cashIncome.date, today)),
    db
      .select({ total: sql<string>`coalesce(sum(amount), 0)` })
      .from(expenses)
      .where(eq(expenses.spentOn, today)),
    // 2c. Daily booking income, cash vs. total — last 60 days (includes today).
    // Bucketed by the day each payment was collected (the booking payment
    // ledger), not the booking's event date — so an advance booking's deposit
    // shows up on the day it was paid and a balance paid at the shoot on the shoot day.
    loadDailyPayments(phDateStr(sixtyDaysAgo), tomorrow),
    db
      .select({
        date: cashReports.date,
        staffName: users.name,
        notes: cashReports.notes,
        amountReported: cashReports.amountReported,
      })
      .from(cashReports)
      .innerJoin(users, eq(cashReports.staffId, users.id))
      .where(gte(cashReports.date, phDateStr(sixtyDaysAgo))),
    db
      .select({ date: expenses.spentOn, amount: expenses.amount })
      .from(expenses)
      .where(gte(expenses.spentOn, phDateStr(sixtyDaysAgo))),
    // 3. All staff EOD reports (latest 200) with staff name
    db
      .select({
        id: cashReports.id,
        date: cashReports.date,
        staffName: users.name,
        staffEmail: users.email,
        amountReported: cashReports.amountReported,
        notes: cashReports.notes,
        createdAt: cashReports.createdAt,
      })
      .from(cashReports)
      .innerJoin(users, eq(cashReports.staffId, users.id))
      .orderBy(desc(cashReports.date), desc(cashReports.createdAt))
      .limit(200),
    // 4. Manually logged income per date (to compute "expected" per EOD report)
    db
      .select({
        date: cashIncome.date,
        total: sql<string>`coalesce(sum(${cashIncome.amount}), 0)`,
      })
      .from(cashIncome)
      .groupBy(cashIncome.date),
    // 5. Withdrawals
    db
      .select({
        id: cashWithdrawals.id,
        date: cashWithdrawals.date,
        amount: cashWithdrawals.amount,
        reason: cashWithdrawals.reason,
        notes: cashWithdrawals.notes,
        withdrawnByName: users.name,
        withdrawnByEmail: users.email,
      })
      .from(cashWithdrawals)
      .leftJoin(users, eq(cashWithdrawals.withdrawnBy, users.id))
      .orderBy(desc(cashWithdrawals.date), desc(cashWithdrawals.createdAt))
      .limit(100),
    // 6. Income log
    db
      .select({
        id: cashIncome.id,
        date: cashIncome.date,
        amount: cashIncome.amount,
        source: cashIncome.source,
        notes: cashIncome.notes,
        recordedByName: users.name,
        recordedByEmail: users.email,
      })
      .from(cashIncome)
      .leftJoin(users, eq(cashIncome.recordedBy, users.id))
      .orderBy(desc(cashIncome.date), desc(cashIncome.createdAt))
      .limit(100),
    // 7. Staff cash advances — all-time, for accurate outstanding balances
    db
      .select({ id: users.id, name: users.name, email: users.email })
      .from(users)
      .where(and(eq(users.active, true), ne(users.role, 'client')))
      .orderBy(users.name),
    db
      .select({
        id: cashAdvances.id,
        date: cashAdvances.date,
        staffId: cashAdvances.staffId,
        staffName: users.name,
        staffEmail: users.email,
        type: cashAdvances.type,
        amount: cashAdvances.amount,
        reason: cashAdvances.reason,
        notes: cashAdvances.notes,
      })
      .from(cashAdvances)
      .innerJoin(users, eq(cashAdvances.staffId, users.id))
      .orderBy(desc(cashAdvances.date), desc(cashAdvances.createdAt)),
    // Source picker for the "Record cash income" form
    listIncomeSources(today),
    // Staff change requests waiting for an admin, oldest first.
    db
      .select({
        id: cashEditRequests.id,
        entityType: cashEditRequests.entityType,
        reason: cashEditRequests.reason,
        oldValues: cashEditRequests.oldValues,
        newValues: cashEditRequests.newValues,
        createdAt: cashEditRequests.createdAt,
        requesterName: users.name,
        requesterEmail: users.email,
      })
      .from(cashEditRequests)
      .innerJoin(users, eq(cashEditRequests.requestedBy, users.id))
      .where(eq(cashEditRequests.status, 'pending'))
      .orderBy(cashEditRequests.createdAt),
  ]);

  const {
    openingBalanceRaw,
    openingBalance,
    openingBalanceDate,
    totalIn,
    totalExpenses,
    totalWithdrawn,
  } = studioTotals;
  const studioBalance = openingBalance + totalIn - totalExpenses - totalWithdrawn;

  const todayIn = parseFloat(todayIncomeRow?.total ?? '0');
  const todayOut = parseFloat(todayExpRow?.total ?? '0');
  const todayNet = todayIn - todayOut;

  // 2b. Booking income for today — an independent, system-derived cross-check
  // against the manually-reported `todayIn` above: every booking payment
  // collected today (from the same 60-day ledger load).
  const todayBookingIncome = dailyTotals.get(today)?.total ?? 0;
  const bookingIncomeVariance = todayIn - todayBookingIncome;

  const dailyNotes = new Map<string, string[]>();
  const dailyReported = new Map<string, number>();
  for (const row of dailyReportRows) {
    if (row.notes) {
      const list = dailyNotes.get(row.date) ?? [];
      list.push(`${row.staffName ?? 'Staff'}: ${row.notes}`);
      dailyNotes.set(row.date, list);
    }
    dailyReported.set(
      row.date,
      (dailyReported.get(row.date) ?? 0) + parseFloat(row.amountReported),
    );
  }

  const dailyExpenses = new Map<string, number>();
  for (const row of dailyExpenseRows) {
    dailyExpenses.set(row.date, (dailyExpenses.get(row.date) ?? 0) + parseFloat(row.amount));
  }

  // Union of dates with booking income, an EOD report, and/or expenses, so a
  // day with only one of those still gets a row.
  const allDates = new Set([
    ...dailyTotals.keys(),
    ...dailyReported.keys(),
    ...dailyExpenses.keys(),
  ]);

  const dailyBreakdown = Array.from(allDates)
    .map((date) => {
      const { cash, total } = dailyTotals.get(date) ?? { cash: 0, total: 0 };
      return {
        date,
        cash,
        total,
        expenses: dailyExpenses.get(date) ?? 0,
        reported: dailyReported.get(date) ?? null,
        notes: dailyNotes.get(date)?.join(' · ') ?? '',
      };
    })
    .sort((a, b) => b.date.localeCompare(a.date));

  const dailyBreakdownTotals = dailyBreakdown.reduce(
    (acc, row) => ({
      cash: acc.cash + row.cash,
      total: acc.total + row.total,
      expenses: acc.expenses + row.expenses,
      reported: acc.reported + (row.reported ?? 0),
    }),
    { cash: 0, total: 0, expenses: 0, reported: 0 },
  );

  const revenueByDate = new Map(dailyRevenue.map((r) => [r.date, parseFloat(r.total)]));

  const advanceBalances = new Map<string, { name: string; advanced: number; repaid: number }>();
  for (const row of advanceRows) {
    const entry = advanceBalances.get(row.staffId) ?? {
      name: row.staffName ?? row.staffEmail ?? '—',
      advanced: 0,
      repaid: 0,
    };
    const amount = parseFloat(row.amount);
    if (row.type === 'advance') entry.advanced += amount;
    else entry.repaid += amount;
    advanceBalances.set(row.staffId, entry);
  }
  const advanceBalanceRows = Array.from(advanceBalances.values())
    .map((b) => ({ ...b, outstanding: b.advanced - b.repaid }))
    .sort((a, b) => b.outstanding - a.outstanding);

  return (
    <div className="px-4 py-8 space-y-10">
      <div>
        <h1 className="text-xl font-semibold text-zinc-900 dark:text-zinc-100">Cash Flow</h1>
        <p className="mt-1 text-sm text-zinc-500">Studio cash overview — all staff, all time.</p>
      </div>

      {pendingEdits.length > 0 && (
        <section className="rounded-lg border border-amber-200 bg-amber-50/60 p-5 dark:border-amber-900/60 dark:bg-amber-950/10">
          <h2 className="text-sm font-semibold text-zinc-800 dark:text-zinc-200 mb-1">
            Change requests waiting for you ({pendingEdits.length})
          </h2>
          <p className="mb-3 text-xs text-zinc-500">
            Staff asked to change entries they already saved. The saved values stay in every total
            until you approve.
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-amber-200 text-left text-xs text-zinc-500 dark:border-amber-900/60">
                  <th className="pb-2 pr-4 font-medium">Asked</th>
                  <th className="pb-2 pr-4 font-medium">Staff</th>
                  <th className="pb-2 pr-4 font-medium">Entry</th>
                  <th className="pb-2 pr-4 font-medium">Change</th>
                  <th className="pb-2 pr-4 font-medium">Why</th>
                  <th className="pb-2 font-medium">
                    <span className="sr-only">Decision</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-amber-100 dark:divide-amber-900/40">
                {pendingEdits.map((r) => (
                  <tr key={r.id} className="align-top">
                    <td className="py-3 pr-4 text-xs text-zinc-500 whitespace-nowrap">
                      {phDateTime(r.createdAt)}
                    </td>
                    <td className="py-3 pr-4 text-zinc-800 dark:text-zinc-200">
                      {r.requesterName ?? r.requesterEmail}
                    </td>
                    <td className="py-3 pr-4 text-zinc-800 dark:text-zinc-200 whitespace-nowrap">
                      {CASH_EDIT_KIND_LABELS[r.entityType]}
                      <span className="block text-xs text-zinc-500">{r.oldValues.date}</span>
                    </td>
                    <td className="py-3 pr-4">
                      <ChangeList kind={r.entityType} before={r.oldValues} after={r.newValues} />
                    </td>
                    <td className="py-3 pr-4 text-xs text-zinc-600 dark:text-zinc-400 max-w-[220px]">
                      {r.reason}
                    </td>
                    <td className="py-3">
                      <ReviewEditButtons requestId={r.id} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Summary cards */}
      <div>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Card label="Cash in studio" value={fmt(studioBalance)} highlight />
          <Card
            label={
              openingBalanceDate ? `Collected (since ${openingBalanceDate})` : 'Total collected'
            }
            value={fmt(totalIn)}
          />
          <Card
            label={openingBalanceDate ? `Expenses (since ${openingBalanceDate})` : 'Total expenses'}
            value={`−${fmt(totalExpenses)}`}
            dim
          />
          <Card
            label={
              openingBalanceDate ? `Withdrawn (since ${openingBalanceDate})` : 'Total withdrawn'
            }
            value={`−${fmt(totalWithdrawn)}`}
            dim
          />
        </div>
        <div className="mt-2">
          <OpeningBalanceForm currentAmount={openingBalanceRaw} currentDate={openingBalanceDate} />
        </div>
      </div>

      {/* Today strip */}
      <div className="rounded-lg border border-zinc-200 bg-zinc-50 px-5 py-4 dark:border-zinc-800 dark:bg-zinc-900/50">
        <p className="text-xs font-medium text-zinc-500 uppercase tracking-wide mb-3">
          Today — {today}
        </p>
        <div className="flex flex-wrap gap-8">
          <Stat label="Collected (reported)" value={fmt(todayIn)} />
          <Stat
            label={
              <>
                <AutoIcon /> Booking income (auto)
              </>
            }
            value={fmt(todayBookingIncome)}
          />
          <Stat label="Expenses" value={fmt(todayOut)} />
          <Stat label="Net" value={fmt(todayNet)} bold />
        </div>
        <p className="mt-3 text-xs text-zinc-500">
          Booking income is computed automatically from today's bookings and advance bookings paid
          today (packages + add-ons) — an independent check against the manually reported total.{' '}
          {Math.abs(bookingIncomeVariance) < 0.01 ? (
            <span className="font-medium text-emerald-600 dark:text-emerald-400">
              ✓ matches reported income
            </span>
          ) : (
            <>
              Differs by{' '}
              <span className="font-medium">
                {bookingIncomeVariance > 0 ? '' : '−'}
                {fmt(Math.abs(bookingIncomeVariance))}
              </span>{' '}
              from what was reported.
            </>
          )}
        </p>
      </div>

      {/* Daily booking income — cash vs. total, system-computed */}
      <section>
        <h2 className="text-sm font-semibold text-zinc-800 dark:text-zinc-200 mb-1">
          Daily booking income — cash vs. total
        </h2>
        <p className="mb-1 text-xs text-zinc-500">
          Bucketed by the date each payment was taken. Last 60 days. "Expenses" is that day's
          recorded expenses (from the Expenses module). "Reported EOD" is the sum of staff cash
          counts submitted for that date; notes are pulled from those same reports.
        </p>
        <p className="mb-3 flex items-center gap-1.5 text-xs text-zinc-500">
          <AutoIcon /> = calculated automatically from booking data, not typed in by staff.
        </p>
        {dailyBreakdown.length === 0 ? (
          <p className="text-sm text-zinc-400">No booking income in the last 60 days.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-zinc-200 text-left text-xs text-zinc-500 dark:border-zinc-800">
                  <th className="pb-2 pr-4 font-medium">Date</th>
                  <th className="pb-2 pr-4 text-right font-medium">
                    <span className="inline-flex items-center gap-1">
                      <AutoIcon /> Paid in cash (studio)
                    </span>
                  </th>
                  <th className="pb-2 pr-4 text-right font-medium">
                    <span className="inline-flex items-center gap-1">
                      <AutoIcon /> Total for the day
                    </span>
                  </th>
                  <th className="pb-2 pr-4 text-right font-medium">Expenses</th>
                  <th className="pb-2 pr-4 text-right font-medium">Reported EOD</th>
                  <th className="pb-2 font-medium">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {dailyBreakdown.map((row) => (
                  <tr key={row.date}>
                    <td className="py-3 pr-4 text-zinc-500 whitespace-nowrap">{row.date}</td>
                    <td className="py-3 pr-4 text-right font-medium text-zinc-800 dark:text-zinc-200 whitespace-nowrap">
                      {fmt(row.cash)}
                    </td>
                    <td className="py-3 pr-4 text-right font-medium text-zinc-800 dark:text-zinc-200 whitespace-nowrap">
                      {fmt(row.total)}
                    </td>
                    <td className="py-3 pr-4 text-right font-medium text-zinc-800 dark:text-zinc-200 whitespace-nowrap">
                      {row.expenses > 0 ? `−${fmt(row.expenses)}` : fmt(0)}
                    </td>
                    <td className="py-3 pr-4 text-right font-medium text-zinc-800 dark:text-zinc-200 whitespace-nowrap">
                      {row.reported !== null ? (
                        fmt(row.reported)
                      ) : (
                        <span className="text-zinc-400 text-xs font-normal">not submitted</span>
                      )}
                    </td>
                    <td className="py-3 text-zinc-400 text-xs max-w-[240px] truncate">
                      {row.notes || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-zinc-200 dark:border-zinc-800">
                  <td className="py-3 pr-4 font-semibold text-zinc-900 dark:text-zinc-100">
                    Total ({dailyBreakdown.length} day{dailyBreakdown.length === 1 ? '' : 's'})
                  </td>
                  <td className="py-3 pr-4 text-right font-semibold text-zinc-900 dark:text-zinc-100 whitespace-nowrap">
                    {fmt(dailyBreakdownTotals.cash)}
                  </td>
                  <td className="py-3 pr-4 text-right font-semibold text-zinc-900 dark:text-zinc-100 whitespace-nowrap">
                    {fmt(dailyBreakdownTotals.total)}
                  </td>
                  <td className="py-3 pr-4 text-right font-semibold text-zinc-900 dark:text-zinc-100 whitespace-nowrap">
                    {dailyBreakdownTotals.expenses > 0
                      ? `−${fmt(dailyBreakdownTotals.expenses)}`
                      : fmt(0)}
                  </td>
                  <td className="py-3 pr-4 text-right font-semibold text-zinc-900 dark:text-zinc-100 whitespace-nowrap">
                    {fmt(dailyBreakdownTotals.reported)}
                  </td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </section>

      {/* Record income / withdrawal */}
      <div className="grid gap-8 sm:grid-cols-2">
        <section>
          <h2 className="text-sm font-semibold text-zinc-800 dark:text-zinc-200 mb-3">
            Record cash income
          </h2>
          <IncomeForm defaultDate={today} initialSources={incomeSources} />
        </section>
        <section>
          <h2 className="text-sm font-semibold text-zinc-800 dark:text-zinc-200 mb-3">
            Record cash withdrawal
          </h2>
          <WithdrawalForm defaultDate={today} />
        </section>
      </div>

      {/* Staff EOD reports */}
      <section>
        <h2 className="text-sm font-semibold text-zinc-800 dark:text-zinc-200 mb-3">
          Staff EOD reports
        </h2>
        {reports.length === 0 ? (
          <p className="text-sm text-zinc-400">No reports submitted yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-zinc-200 text-left text-xs text-zinc-500 dark:border-zinc-800">
                  <th className="pb-2 font-medium">Date</th>
                  <th className="pb-2 font-medium">Staff</th>
                  <th className="pb-2 text-right font-medium">Expected</th>
                  <th className="pb-2 text-right font-medium">Reported</th>
                  <th className="pb-2 text-center font-medium">Variance</th>
                  <th className="pb-2 font-medium">Notes</th>
                  <th className="pb-2 font-medium">
                    <span className="sr-only">Edit</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {reports.map((r) => {
                  const expected = revenueByDate.get(r.date) ?? 0;
                  const reported = parseFloat(r.amountReported);
                  const variance = reported - expected;
                  return (
                    <tr key={r.id}>
                      <td className="py-3 pr-4 text-zinc-500 whitespace-nowrap">{r.date}</td>
                      <td className="py-3 pr-4 text-zinc-800 dark:text-zinc-200">
                        {r.staffName ?? r.staffEmail ?? '—'}
                      </td>
                      <td className="py-3 pr-4 text-right text-zinc-500 whitespace-nowrap">
                        {fmt(expected)}
                      </td>
                      <td className="py-3 pr-4 text-right font-medium text-zinc-800 dark:text-zinc-200 whitespace-nowrap">
                        {fmt(reported)}
                      </td>
                      <td className="py-3 pr-4 text-center">{varianceBadge(variance)}</td>
                      <td className="py-3 pr-4 text-zinc-400 text-xs max-w-[200px] truncate">
                        {r.notes ?? '—'}
                      </td>
                      <td className="py-3 text-right">
                        <EditEntryDialog
                          kind="cash_report"
                          id={r.id}
                          values={{
                            date: r.date,
                            amount: normalizeAmount(r.amountReported),
                            notes: r.notes,
                          }}
                          mode="direct"
                          maxDate={today}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Income log */}
      <section>
        <h2 className="text-sm font-semibold text-zinc-800 dark:text-zinc-200 mb-3">Income log</h2>
        {incomeEntries.length === 0 ? (
          <p className="text-sm text-zinc-400">No income recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-zinc-200 text-left text-xs text-zinc-500 dark:border-zinc-800">
                  <th className="pb-2 font-medium">Date</th>
                  <th className="pb-2 font-medium">Source</th>
                  <th className="pb-2 font-medium">By</th>
                  <th className="pb-2 text-right font-medium">Amount</th>
                  <th className="pb-2 font-medium">Notes</th>
                  <th className="pb-2 font-medium">
                    <span className="sr-only">Edit</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {incomeEntries.map((e) => (
                  <tr key={e.id}>
                    <td className="py-3 pr-4 text-zinc-500 whitespace-nowrap">{e.date}</td>
                    <td className="py-3 pr-4 text-zinc-800 dark:text-zinc-200">{e.source}</td>
                    <td className="py-3 pr-4 text-zinc-500">
                      {e.recordedByName ?? e.recordedByEmail ?? '—'}
                    </td>
                    <td className="py-3 pr-4 text-right font-medium text-zinc-800 dark:text-zinc-200 whitespace-nowrap">
                      {fmt(e.amount)}
                    </td>
                    <td className="py-3 pr-4 text-zinc-400 text-xs max-w-[160px] truncate">
                      {e.notes ?? '—'}
                    </td>
                    <td className="py-3 text-right">
                      <EditEntryDialog
                        kind="cash_income"
                        id={e.id}
                        values={{
                          date: e.date,
                          amount: normalizeAmount(e.amount),
                          source: e.source,
                          notes: e.notes,
                        }}
                        mode="direct"
                        maxDate={today}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Withdrawals log */}
      <section>
        <h2 className="text-sm font-semibold text-zinc-800 dark:text-zinc-200 mb-3">
          Withdrawal log
        </h2>
        {withdrawals.length === 0 ? (
          <p className="text-sm text-zinc-400">No withdrawals recorded.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-zinc-200 text-left text-xs text-zinc-500 dark:border-zinc-800">
                  <th className="pb-2 font-medium">Date</th>
                  <th className="pb-2 font-medium">Reason</th>
                  <th className="pb-2 font-medium">By</th>
                  <th className="pb-2 text-right font-medium">Amount</th>
                  <th className="pb-2 font-medium">Notes</th>
                  <th className="pb-2 font-medium">
                    <span className="sr-only">Edit</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {withdrawals.map((w) => (
                  <tr key={w.id}>
                    <td className="py-3 pr-4 text-zinc-500 whitespace-nowrap">{w.date}</td>
                    <td className="py-3 pr-4 text-zinc-800 dark:text-zinc-200">{w.reason}</td>
                    <td className="py-3 pr-4 text-zinc-500">
                      {w.withdrawnByName ?? w.withdrawnByEmail ?? '—'}
                    </td>
                    <td className="py-3 pr-4 text-right font-medium text-zinc-800 dark:text-zinc-200 whitespace-nowrap">
                      {fmt(w.amount)}
                    </td>
                    <td className="py-3 pr-4 text-zinc-400 text-xs max-w-[160px] truncate">
                      {w.notes ?? '—'}
                    </td>
                    <td className="py-3 text-right">
                      <EditEntryDialog
                        kind="cash_withdrawal"
                        id={w.id}
                        values={{
                          date: w.date,
                          amount: normalizeAmount(w.amount),
                          reason: w.reason,
                          notes: w.notes,
                        }}
                        mode="direct"
                        maxDate={today}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Staff cash advances */}
      <section>
        <h2 className="text-sm font-semibold text-zinc-800 dark:text-zinc-200 mb-1">
          Staff cash advances
        </h2>
        <p className="mb-3 text-xs text-zinc-500">
          Loans given to staff and their repayments. Outstanding = advanced − repaid, all-time.
          Admin only for now.
        </p>

        {advanceBalanceRows.length > 0 && (
          <div className="mb-6 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-zinc-200 text-left text-xs text-zinc-500 dark:border-zinc-800">
                  <th className="pb-2 pr-4 font-medium">Staff</th>
                  <th className="pb-2 pr-4 text-right font-medium">Advanced</th>
                  <th className="pb-2 pr-4 text-right font-medium">Repaid</th>
                  <th className="pb-2 text-right font-medium">Outstanding</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {advanceBalanceRows.map((b) => (
                  <tr key={b.name}>
                    <td className="py-3 pr-4 text-zinc-800 dark:text-zinc-200">{b.name}</td>
                    <td className="py-3 pr-4 text-right text-zinc-500 whitespace-nowrap">
                      {fmt(b.advanced)}
                    </td>
                    <td className="py-3 pr-4 text-right text-zinc-500 whitespace-nowrap">
                      {fmt(b.repaid)}
                    </td>
                    <td
                      className={`py-3 text-right font-semibold whitespace-nowrap ${
                        b.outstanding > 0.01
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-emerald-600 dark:text-emerald-400'
                      }`}
                    >
                      {fmt(b.outstanding)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="mb-6 max-w-md">
          <CashAdvanceForm defaultDate={today} staffOptions={activeStaff} />
        </div>

        {advanceRows.length === 0 ? (
          <p className="text-sm text-zinc-400">No cash advances recorded.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-zinc-200 text-left text-xs text-zinc-500 dark:border-zinc-800">
                  <th className="pb-2 pr-4 font-medium">Date</th>
                  <th className="pb-2 pr-4 font-medium">Staff</th>
                  <th className="pb-2 pr-4 font-medium">Type</th>
                  <th className="pb-2 pr-4 text-right font-medium">Amount</th>
                  <th className="pb-2 pr-4 font-medium">Reason</th>
                  <th className="pb-2 font-medium">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {advanceRows.map((row) => (
                  <tr key={row.id}>
                    <td className="py-3 pr-4 text-zinc-500 whitespace-nowrap">{row.date}</td>
                    <td className="py-3 pr-4 text-zinc-800 dark:text-zinc-200">
                      {row.staffName ?? row.staffEmail ?? '—'}
                    </td>
                    <td className="py-3 pr-4">
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                          row.type === 'advance'
                            ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/30 dark:text-amber-400'
                            : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-400'
                        }`}
                      >
                        {row.type === 'advance' ? 'Advance' : 'Repayment'}
                      </span>
                    </td>
                    <td className="py-3 pr-4 text-right font-medium text-zinc-800 dark:text-zinc-200 whitespace-nowrap">
                      {fmt(row.amount)}
                    </td>
                    <td className="py-3 pr-4 text-zinc-500 text-xs max-w-[160px] truncate">
                      {row.reason ?? '—'}
                    </td>
                    <td className="py-3 text-zinc-400 text-xs max-w-[160px] truncate">
                      {row.notes ?? '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

// ── Staff View ─────────────────────────────────────────────────────────
async function StaffView({
  today,
  staffId,
  staffName,
}: {
  today: string;
  staffId: string;
  staffName: string;
}) {
  // Their EOD reports, their manually logged income by day, and the income-source
  // picker — independent, so fetched in parallel.
  const since = phDateStr(new Date(Date.now() - 60 * 86_400_000));
  const [
    reports,
    dailyRevenue,
    incomeSources,
    [lockedToday],
    lockedRows,
    myIncome,
    myWithdrawals,
    myRequests,
    adminEdits,
  ] = await Promise.all([
    db
      .select({
        id: cashReports.id,
        date: cashReports.date,
        amountReported: cashReports.amountReported,
        notes: cashReports.notes,
      })
      .from(cashReports)
      .where(eq(cashReports.staffId, staffId))
      .orderBy(desc(cashReports.date))
      .limit(60),
    db
      .select({
        date: cashIncome.date,
        cashIn: sql<string>`coalesce(sum(${cashIncome.amount}), 0)`,
      })
      .from(cashIncome)
      .where(eq(cashIncome.recordedBy, staffId))
      .groupBy(cashIncome.date)
      .orderBy(desc(cashIncome.date))
      .limit(60),
    listIncomeSources(today),
    // An admin confirmed today's EOD on the Audit page: staff can't resubmit it.
    db
      .select({ amountReported: cashReports.amountReported })
      .from(cashReports)
      .where(and(eq(cashReports.date, today), isNotNull(cashReports.editedBy)))
      .limit(1),
    // Days an admin confirmed on the Audit page: their EODs can't be changed by staff.
    db
      .selectDistinct({ date: cashReports.date })
      .from(cashReports)
      .where(and(gte(cashReports.date, since), isNotNull(cashReports.editedBy))),
    db
      .select({
        id: cashIncome.id,
        date: cashIncome.date,
        amount: cashIncome.amount,
        source: cashIncome.source,
        notes: cashIncome.notes,
      })
      .from(cashIncome)
      .where(and(eq(cashIncome.recordedBy, staffId), gte(cashIncome.date, since)))
      .orderBy(desc(cashIncome.date), desc(cashIncome.createdAt))
      .limit(100),
    db
      .select({
        id: cashWithdrawals.id,
        date: cashWithdrawals.date,
        amount: cashWithdrawals.amount,
        reason: cashWithdrawals.reason,
        notes: cashWithdrawals.notes,
      })
      .from(cashWithdrawals)
      .where(and(eq(cashWithdrawals.withdrawnBy, staffId), gte(cashWithdrawals.date, since)))
      .orderBy(desc(cashWithdrawals.date), desc(cashWithdrawals.createdAt))
      .limit(100),
    // Their change requests, newest first: the first one per entry is its status.
    db
      .select({
        entityType: cashEditRequests.entityType,
        entityId: cashEditRequests.entityId,
        status: cashEditRequests.status,
        newValues: cashEditRequests.newValues,
        reviewNote: cashEditRequests.reviewNote,
        createdAt: cashEditRequests.createdAt,
        reviewedAt: cashEditRequests.reviewedAt,
      })
      .from(cashEditRequests)
      .where(
        and(
          eq(cashEditRequests.requestedBy, staffId),
          gte(cashEditRequests.createdAt, new Date(Date.now() - 90 * 86_400_000)),
        ),
      )
      .orderBy(desc(cashEditRequests.createdAt))
      .limit(300),
    // Direct admin edits, newest first. They're only in the activity log, so a
    // later one has to be checked against each entry's latest request.
    db
      .select({
        entityType: activityLog.entityType,
        entityId: activityLog.entityId,
        summary: activityLog.summary,
        createdAt: activityLog.createdAt,
      })
      .from(activityLog)
      .where(
        and(
          eq(activityLog.action, 'admin_edit'),
          gte(activityLog.createdAt, new Date(Date.now() - 90 * 86_400_000)),
        ),
      )
      .orderBy(desc(activityLog.createdAt))
      .limit(500),
  ]);

  const lockedDates = new Set(lockedRows.map((r) => r.date));
  const latestRequest = new Map<string, EditRequestStatus>();
  for (const r of myRequests) {
    const key = `${r.entityType}:${r.entityId}`;
    if (!latestRequest.has(key)) latestRequest.set(key, r);
  }
  const latestAdminEdit = new Map<string, { at: Date; reason: string | null }>();
  for (const e of adminEdits) {
    const key = `${e.entityType}:${e.entityId}`;
    if (latestAdminEdit.has(key)) continue;
    const reason = (e.summary as { reason?: unknown } | null)?.reason;
    latestAdminEdit.set(key, {
      at: e.createdAt,
      reason: typeof reason === 'string' ? reason : null,
    });
  }
  const requestFor = (kind: CashEditKind, id: string) => latestRequest.get(`${kind}:${id}`) ?? null;
  const pendingFor = (kind: CashEditKind, id: string) => {
    const r = requestFor(kind, id);
    return r?.status === 'pending' ? r.newValues : null;
  };
  /** What the entry's badge shows: an admin edit newer than the latest request wins. */
  const statusFor = (kind: CashEditKind, id: string): EntryEditStatus | null => {
    const request = requestFor(kind, id);
    const edit = latestAdminEdit.get(`${kind}:${id}`);
    if (edit && (!request || edit.at >= (request.reviewedAt ?? request.createdAt))) {
      return { type: 'admin_edit', reason: edit.reason };
    }
    return request ? { type: 'request', ...request } : null;
  };

  const myEntries = [
    ...myIncome.map((e) => ({
      kind: 'cash_income' as const,
      id: e.id,
      date: e.date,
      detail: e.source,
      amount: e.amount,
      notes: e.notes,
      values: {
        date: e.date,
        amount: normalizeAmount(e.amount),
        source: e.source,
        notes: e.notes,
      },
    })),
    ...myWithdrawals.map((w) => ({
      kind: 'cash_withdrawal' as const,
      id: w.id,
      date: w.date,
      detail: w.reason,
      amount: w.amount,
      notes: w.notes,
      values: {
        date: w.date,
        amount: normalizeAmount(w.amount),
        reason: w.reason,
        notes: w.notes,
      },
    })),
  ].sort((a, b) => b.date.localeCompare(a.date));

  const revenueByDate = new Map(dailyRevenue.map((r) => [r.date, parseFloat(r.cashIn)]));

  // Today's existing report (if any)
  const todayReport = reports.find((r) => r.date === today);

  // Build unified day list (union of report dates + booking dates, last 60 days)
  const allDates = new Set([...reports.map((r) => r.date), ...dailyRevenue.map((r) => r.date)]);
  const sortedDates = [...allDates].sort((a, b) => (a > b ? -1 : 1)).slice(0, 60);

  return (
    <div className="px-4 py-8 space-y-10">
      <div>
        <h1 className="text-xl font-semibold text-zinc-900 dark:text-zinc-100">My Cash Flow</h1>
        <p className="mt-1 text-sm text-zinc-500">{staffName} · Day-by-day cash log</p>
      </div>

      {/* Log income/withdrawals as they happen, side by side with the EOD report */}
      <div className="grid gap-8 sm:grid-cols-2 lg:grid-cols-3">
        <section className="rounded-lg border border-zinc-200 bg-blue-50/60 p-5 dark:border-zinc-800 dark:bg-blue-950/10">
          <h2 className="text-sm font-semibold text-zinc-800 dark:text-zinc-200 mb-3">
            Record cash income
          </h2>
          <IncomeForm defaultDate={today} initialSources={incomeSources} />
        </section>

        <section className="rounded-lg border border-zinc-200 bg-rose-50/60 p-5 dark:border-zinc-800 dark:bg-rose-950/10">
          <h2 className="text-sm font-semibold text-zinc-800 dark:text-zinc-200 mb-3">
            Record cash withdrawal
          </h2>
          <WithdrawalForm defaultDate={today} />
        </section>

        <section className="rounded-lg border border-zinc-200 bg-zinc-50 p-5 dark:border-zinc-800 dark:bg-zinc-900/50">
          <p className="text-xs font-medium text-zinc-500 uppercase tracking-wide mb-1">
            {today} — EOD report
          </p>
          {todayReport && (
            <p className="text-xs text-zinc-500 mb-3">
              Last submitted: {fmt(todayReport.amountReported)}
              {todayReport.notes ? ` · "${todayReport.notes}"` : ''}
            </p>
          )}
          {lockedToday ? (
            <p className="text-sm text-zinc-700 dark:text-zinc-300">
              Confirmed by an admin: {fmt(lockedToday.amountReported)}. Ask an admin if it needs to
              change.
            </p>
          ) : todayReport ? (
            <div className="space-y-2">
              <p className="text-xs text-zinc-500">
                Saved. To correct it, request a change: an admin approves it before it replaces the
                saved count.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <EditEntryDialog
                  kind="cash_report"
                  id={todayReport.id}
                  values={{
                    date: today,
                    amount: normalizeAmount(todayReport.amountReported),
                    notes: todayReport.notes,
                  }}
                  pending={pendingFor('cash_report', todayReport.id)}
                  mode="request"
                  maxDate={today}
                  triggerLabel="Request a change"
                />
                <EditStatus status={statusFor('cash_report', todayReport.id)} />
              </div>
            </div>
          ) : (
            <CashReportForm defaultDate={today} />
          )}
        </section>
      </div>

      {/* Day-by-day table */}
      <section>
        <h2 className="text-sm font-semibold text-zinc-800 dark:text-zinc-200 mb-3">History</h2>
        {sortedDates.length === 0 ? (
          <p className="text-sm text-zinc-400">No data yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-zinc-200 text-left text-xs text-zinc-500 dark:border-zinc-800">
                  <th className="pb-2 font-medium">Date</th>
                  <th className="pb-2 text-right font-medium">Cash in</th>
                  <th className="pb-2 text-right font-medium">Reported</th>
                  <th className="pb-2 text-center font-medium">Variance</th>
                  <th className="pb-2 font-medium">Notes</th>
                  <th className="pb-2 font-medium">
                    <span className="sr-only">Change</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {sortedDates.map((date) => {
                  const cashIn = revenueByDate.get(date) ?? 0;
                  const report = reports.find((r) => r.date === date);
                  const reported = report ? parseFloat(report.amountReported) : null;
                  const variance = reported !== null ? reported - cashIn : null;

                  return (
                    <tr
                      key={date}
                      className={date === today ? 'bg-zinc-50 dark:bg-zinc-900/40' : ''}
                    >
                      <td className="py-3 pr-4 text-zinc-500 whitespace-nowrap">
                        {date}
                        {date === today && (
                          <span className="ml-1.5 rounded-full bg-zinc-200 px-1.5 py-0.5 text-[10px] text-zinc-500 dark:bg-zinc-700">
                            today
                          </span>
                        )}
                      </td>
                      <td className="py-3 pr-4 text-right text-zinc-500 whitespace-nowrap">
                        {cashIn > 0 ? fmt(cashIn) : '—'}
                      </td>
                      <td className="py-3 pr-4 text-right font-medium text-zinc-800 dark:text-zinc-200 whitespace-nowrap">
                        {reported !== null ? (
                          fmt(reported)
                        ) : (
                          <span className="text-zinc-400 text-xs">not submitted</span>
                        )}
                      </td>
                      <td className="py-3 pr-4 text-center">
                        {variance !== null ? varianceBadge(variance) : '—'}
                      </td>
                      <td className="py-3 pr-4 text-zinc-400 text-xs max-w-[160px] truncate">
                        {report?.notes ?? '—'}
                      </td>
                      <td className="py-3 text-right whitespace-nowrap">
                        {report &&
                          (lockedDates.has(date) ? (
                            <span className="text-xs text-zinc-400">Confirmed by admin</span>
                          ) : (
                            <span className="inline-flex flex-wrap items-center justify-end gap-2">
                              <EditStatus status={statusFor('cash_report', report.id)} />
                              <EditEntryDialog
                                kind="cash_report"
                                id={report.id}
                                values={{
                                  date,
                                  amount: normalizeAmount(report.amountReported),
                                  notes: report.notes,
                                }}
                                pending={pendingFor('cash_report', report.id)}
                                mode="request"
                                maxDate={today}
                              />
                            </span>
                          ))}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Their own income + withdrawals, so they can ask to correct one */}
      <section>
        <h2 className="text-sm font-semibold text-zinc-800 dark:text-zinc-200 mb-1">
          My income &amp; withdrawals
        </h2>
        <p className="mb-3 text-xs text-zinc-500">
          Last 60 days. Saved entries change only after an admin approves your request.
        </p>
        {myEntries.length === 0 ? (
          <p className="text-sm text-zinc-400">Nothing recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-zinc-200 text-left text-xs text-zinc-500 dark:border-zinc-800">
                  <th className="pb-2 pr-4 font-medium">Date</th>
                  <th className="pb-2 pr-4 font-medium">Type</th>
                  <th className="pb-2 pr-4 font-medium">Source / reason</th>
                  <th className="pb-2 pr-4 text-right font-medium">Amount</th>
                  <th className="pb-2 pr-4 font-medium">Notes</th>
                  <th className="pb-2 font-medium">
                    <span className="sr-only">Change</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {myEntries.map((e) => (
                  <tr key={`${e.kind}:${e.id}`}>
                    <td className="py-3 pr-4 text-zinc-500 whitespace-nowrap">{e.date}</td>
                    <td className="py-3 pr-4 text-zinc-500 whitespace-nowrap">
                      {e.kind === 'cash_income' ? 'Income' : 'Withdrawal'}
                    </td>
                    <td className="py-3 pr-4 text-zinc-800 dark:text-zinc-200">{e.detail}</td>
                    <td className="py-3 pr-4 text-right font-medium text-zinc-800 dark:text-zinc-200 whitespace-nowrap">
                      {e.kind === 'cash_withdrawal' ? '−' : ''}
                      {fmt(e.amount)}
                    </td>
                    <td className="py-3 pr-4 text-zinc-400 text-xs max-w-[160px] truncate">
                      {e.notes ?? '—'}
                    </td>
                    <td className="py-3 text-right whitespace-nowrap">
                      <span className="inline-flex flex-wrap items-center justify-end gap-2">
                        <EditStatus status={statusFor(e.kind, e.id)} />
                        <EditEntryDialog
                          kind={e.kind}
                          id={e.id}
                          values={e.values}
                          pending={pendingFor(e.kind, e.id)}
                          mode="request"
                          maxDate={today}
                        />
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

// ── Change requests ────────────────────────────────────────────────────
type EditRequestStatus = {
  status: 'pending' | 'approved' | 'rejected' | 'superseded';
  newValues: CashEditValues;
  reviewNote: string | null;
  createdAt: Date;
  reviewedAt: Date | null;
};

type EntryEditStatus =
  | ({ type: 'request' } & EditRequestStatus)
  | { type: 'admin_edit'; reason: string | null };

const phDateTime = (d: Date) =>
  d.toLocaleString('en-PH', { timeZone: PH_TIMEZONE, dateStyle: 'medium', timeStyle: 'short' });

const showValue = (field: string, value: string | null) =>
  value === null ? '—' : field === 'amount' ? fmt(value) : value;

/** "Amount ₱500 → ₱450" per changed field. */
function ChangeList({
  kind,
  before,
  after,
}: {
  kind: CashEditKind;
  before: CashEditValues;
  after: CashEditValues;
}) {
  return (
    <ul className="space-y-0.5 text-xs">
      {diffCashEdit(kind, before, after).map((c) => (
        <li key={c.field} className="text-zinc-600 dark:text-zinc-400">
          <span className="text-zinc-500">{CASH_EDIT_FIELD_LABELS[c.field] ?? c.field}: </span>
          <span className="line-through decoration-zinc-400">{showValue(c.field, c.from)}</span>
          {' → '}
          <span className="font-semibold text-zinc-900 dark:text-zinc-100">
            {showValue(c.field, c.to)}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Staff-facing status of an entry: their latest request, or a newer admin edit. */
function EditStatus({ status }: { status: EntryEditStatus | null }) {
  if (!status) return null;
  const base = 'rounded-full px-2 py-0.5 text-xs font-medium';
  if (status.type === 'admin_edit' || status.status === 'superseded') {
    // Superseded as the latest request also means an admin edited it directly.
    const reason = status.type === 'admin_edit' ? status.reason : null;
    return (
      <span
        className={`${base} bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400`}
        title={reason ?? undefined}
      >
        Edited by admin{reason ? `: ${reason}` : ''}
      </span>
    );
  }
  const request = status;
  if (request.status === 'pending') {
    return (
      <span
        className={`${base} bg-amber-50 text-amber-700 dark:bg-amber-950/30 dark:text-amber-400`}
      >
        {fmt(request.newValues.amount ?? '0')} waiting for approval
      </span>
    );
  }
  if (request.status === 'approved') {
    return (
      <span
        className={`${base} bg-emerald-50 text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-400`}
        title={request.reviewNote ?? undefined}
      >
        Change approved
      </span>
    );
  }
  if (request.status === 'rejected') {
    return (
      <span
        className={`${base} bg-red-50 text-red-600 dark:bg-red-950/30 dark:text-red-400`}
        title={request.reviewNote ?? undefined}
      >
        Change rejected{request.reviewNote ? `: ${request.reviewNote}` : ''}
      </span>
    );
  }
  return null;
}

// ── Micro-components ───────────────────────────────────────────────────
function Card({
  label,
  value,
  highlight,
  dim,
}: {
  label: string;
  value: string;
  highlight?: boolean;
  dim?: boolean;
}) {
  return (
    <div
      className={`rounded-lg border px-4 py-4 ${
        highlight
          ? 'border-zinc-900 bg-zinc-900 dark:border-zinc-100 dark:bg-zinc-100'
          : 'border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900'
      }`}
    >
      <p
        className={`text-xs font-medium mb-1 ${
          highlight ? 'text-zinc-400 dark:text-zinc-600' : 'text-zinc-500'
        }`}
      >
        {label}
      </p>
      <p
        className={`text-lg font-semibold tabular-nums ${
          highlight
            ? 'text-white dark:text-zinc-900'
            : dim
              ? 'text-zinc-400 dark:text-zinc-500'
              : 'text-zinc-900 dark:text-zinc-100'
        }`}
      >
        {value}
      </p>
    </div>
  );
}

function Stat({ label, value, bold }: { label: ReactNode; value: string; bold?: boolean }) {
  return (
    <div>
      <p className="flex items-center gap-1 text-xs text-zinc-500 mb-0.5">{label}</p>
      <p
        className={`text-sm ${bold ? 'font-semibold text-zinc-900 dark:text-zinc-100' : 'text-zinc-600 dark:text-zinc-400'}`}
      >
        {value}
      </p>
    </div>
  );
}
