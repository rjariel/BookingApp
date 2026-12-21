'use client';

import { format, parseISO } from 'date-fns';
import { summarizeAuditDays } from '@/lib/audit';
import type { MonthlyAuditCalendar } from '@/lib/services/reports';
import { AccountedBadge, FIN, fmt, fmtExpenses, fmtLastEod, issueFlag, td, th } from './shared';

/**
 * One row per Mon–Sun week of the selected month. Weeks at the edges of the
 * month include their days from the adjacent month, so every row is a full
 * week. Clicking a week opens it in the daily calendar.
 */
export function WeeklyView({
  calendar,
  onOpenWeek,
  showNet,
}: {
  calendar: MonthlyAuditCalendar;
  onOpenWeek: (date: string) => void;
  /** Net sales is admin-only. */
  showNet: boolean;
}) {
  const rows = calendar.weeks.map((week) => {
    const first = week[0];
    const last = week[week.length - 1];
    return {
      key: first?.date ?? '',
      label:
        first && last
          ? `${format(parseISO(first.date), 'MMM d')} – ${format(parseISO(last.date), 'MMM d')}`
          : '',
      // Open the week on its first day inside the selected month.
      openDate: week.find((d) => d.inMonth)?.date ?? first?.date ?? '',
      summary: summarizeAuditDays(week, calendar.today),
      started: (first?.date ?? '') <= calendar.today,
    };
  });

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[760px] text-sm">
        <thead>
          <tr className="border-b border-zinc-200 dark:border-zinc-800">
            <th className={th}>Week (Mon–Sun)</th>
            <th className={th}>Income</th>
            <th className={th}>Expenses</th>
            {showNet && <th className={th}>Net sales</th>}
            <th className={th}>Last EOD</th>
            <th className={th}>EOD vs expected</th>
            <th className={`${th} !text-left`}>Accounted</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={r.key}
              className="border-b border-zinc-100 hover:bg-zinc-50 dark:border-zinc-800/70 dark:hover:bg-zinc-800/40"
            >
              <td className={td}>
                <button
                  type="button"
                  onClick={() => onOpenWeek(r.openDate)}
                  className="font-medium text-zinc-900 underline-offset-2 hover:underline dark:text-zinc-100"
                >
                  {r.label}
                </button>
              </td>
              <td className={td}>{fmt(r.summary.income)}</td>
              <td className={`${td} ${r.summary.expenses ? FIN.expense : ''}`}>
                {fmtExpenses(r.summary.expenses)}
              </td>
              {showNet && (
                <td className={`${td} font-semibold text-zinc-900 dark:text-zinc-100`}>
                  {fmt(r.summary.net)}
                </td>
              )}
              <td className={td}>{fmtLastEod(r.summary)}</td>
              <td className={td}>{issueFlag(r.summary.variance, r.summary.counts.flagged > 0)}</td>
              <td className={`${td} !text-left`}>
                {r.started ? (
                  <AccountedBadge summary={r.summary} />
                ) : (
                  <span className="text-xs text-zinc-400">Not started</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-3 text-xs text-zinc-500">
        Weeks at the start or end of the month include their days from the neighbouring month, so
        each row is a full Monday–Sunday week. Click a week to see its days.
      </p>
    </div>
  );
}
