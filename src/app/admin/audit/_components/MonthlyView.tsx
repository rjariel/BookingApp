'use client';

import type { AuditMonthSummary, MonthCash } from '@/lib/services/reports';
import { AccountedBadge, FIN, fmt, fmtExpenses, fmtLastEod, issueFlag, td, th } from './shared';

/** Last 12 months, current first. Clicking a month opens it in the daily calendar. */
export function MonthlyView({
  months,
  onOpenMonth,
  showNet,
}: {
  months: AuditMonthSummary[] | null;
  onOpenMonth: (year: number, month: number) => void;
  /** Net sales is admin-only. */
  showNet: boolean;
}) {
  if (!months) return <p className="text-sm text-zinc-400">Loading…</p>;

  const year = months.reduce(
    (acc, m) => ({
      income: acc.income + m.summary.income,
      expenses: acc.expenses + m.summary.expenses,
      net: acc.net + m.summary.net,
    }),
    { income: 0, expenses: 0, net: 0 },
  );

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[760px] text-sm">
        <thead>
          <tr className="border-b border-zinc-200 dark:border-zinc-800">
            <th className={th}>Month</th>
            <th className={th}>Opening cash</th>
            <th className={th}>Income</th>
            <th className={th}>Expenses</th>
            {showNet && <th className={th}>Net sales</th>}
            <th className={th}>Last EOD</th>
            <th className={th}>EOD vs expected</th>
            <th className={`${th} !text-left`}>Accounted</th>
          </tr>
        </thead>
        <tbody>
          {months.map((m) => (
            <tr
              key={`${m.year}-${m.month}`}
              className="border-b border-zinc-100 hover:bg-zinc-50 dark:border-zinc-800/70 dark:hover:bg-zinc-800/40"
            >
              <td className={td}>
                <button
                  type="button"
                  onClick={() => onOpenMonth(m.year, m.month)}
                  className="font-medium text-zinc-900 underline-offset-2 hover:underline dark:text-zinc-100"
                >
                  {m.monthLabel}
                </button>
              </td>
              <td className={td}>
                <OpeningCashCell cash={m.cash} />
              </td>
              <td className={td}>{fmt(m.summary.income)}</td>
              <td className={`${td} ${m.summary.expenses ? FIN.expense : ''}`}>
                {fmtExpenses(m.summary.expenses)}
              </td>
              {showNet && (
                <td className={`${td} font-semibold text-zinc-900 dark:text-zinc-100`}>
                  {fmt(m.summary.net)}
                </td>
              )}
              <td className={td}>{fmtLastEod(m.summary)}</td>
              <td className={td}>{issueFlag(m.summary.variance, m.summary.counts.flagged > 0)}</td>
              <td className={`${td} !text-left`}>
                <AccountedBadge summary={m.summary} />
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t-2 border-zinc-200 dark:border-zinc-700">
            <td className={`${td} font-semibold`}>Last 12 months</td>
            <td className={td} />
            <td className={td}>{fmt(year.income)}</td>
            <td className={`${td} ${year.expenses ? FIN.expense : ''}`}>
              {fmtExpenses(year.expenses)}
            </td>
            {showNet && (
              <td className={`${td} font-semibold text-zinc-900 dark:text-zinc-100`}>
                {fmt(year.net)}
              </td>
            )}
            <td className={td} />
            <td className={td} />
            <td className={td} />
          </tr>
        </tfoot>
      </table>
      <p className="mt-3 text-xs text-zinc-500">
        Opening cash is the physical cash counted in the studio on the 1st of each month (tracked
        from December 2026), checked against the previous month's records.
        {showNet && ' Net sales = Income (from bookings) − Expenses.'} Click a month to see its
        days.
      </p>
    </div>
  );
}

/** Opening count plus its check result; months before tracking show a dash. */
function OpeningCashCell({ cash }: { cash: MonthCash }) {
  if (!cash.tracked) return <span className="text-zinc-400">—</span>;
  if (!cash.opening) {
    return <span className="text-xs font-medium text-amber-700 dark:text-amber-400">Not set</span>;
  }
  const { check } = cash;
  return (
    <span className="inline-flex flex-col items-end">
      <span>{fmt(cash.opening.amount)}</span>
      {check.status === 'match' && (
        <span className="text-[11px] text-emerald-600 dark:text-emerald-400">✓ matches</span>
      )}
      {(check.status === 'short' || check.status === 'over') && (
        <span className="text-[11px] font-medium text-red-600 dark:text-red-400">
          ⚠ {check.status === 'short' ? '−' : '+'}
          {fmt(Math.abs(check.difference))}
        </span>
      )}
    </span>
  );
}
