'use client';

import { format, parseISO } from 'date-fns';
import { useState, useTransition } from 'react';
import { OPENING_CASH_START_MONTH, type OpeningCheck } from '@/lib/audit';
import type { MonthCash } from '@/lib/services/reports';
import { setMonthlyOpeningCash } from '../actions';
import { FIN, fmt } from './shared';

/**
 * The month's opening cash: the physical cash counted in the studio on the
 * 1st, which the owners use as the base for that month. It's verified
 * against last month's records (last opening + last month's cash in/out),
 * and this month's cash movement shows what should be in the studio now.
 * Admins can set or correct the count inline; everyone else sees it
 * read-only. Months before tracking began render nothing.
 */
export function OpeningCash({
  year,
  month,
  monthLabel,
  today,
  cash,
  isAdmin,
  onSaved,
}: {
  year: number;
  month: number;
  monthLabel: string;
  today: string;
  cash: MonthCash;
  isAdmin: boolean;
  onSaved: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  if (!cash.tracked) return null;

  const monthKey = `${year}-${String(month).padStart(2, '0')}`;
  const isCurrentMonth = today.startsWith(monthKey);
  const isFuture = monthKey > today.slice(0, 7);
  const shortMonth = monthLabel.split(' ')[0];
  const { opening, check } = cash;
  const problem = check.status === 'short' || check.status === 'over';

  const submit = (formData: FormData) => {
    setError(null);
    startTransition(async () => {
      const res = await setMonthlyOpeningCash(formData);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setEditing(false);
      onSaved();
    });
  };

  return (
    <div
      className={`rounded-lg border px-5 py-4 ${
        problem
          ? 'border-red-200 bg-red-50/50 dark:border-red-900 dark:bg-red-950/10'
          : opening
            ? 'border-zinc-200 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900/50'
            : 'border-amber-200 bg-amber-50/50 dark:border-amber-900/70 dark:bg-amber-950/10'
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="mb-1 text-xs font-medium uppercase tracking-wide text-zinc-500">
            Opening cash · {shortMonth} 1
          </p>
          {opening ? (
            <>
              <p className="text-xl font-semibold text-zinc-900 dark:text-zinc-100">
                {fmt(opening.amount)}
              </p>
              <p className="mt-0.5 text-xs text-zinc-500">
                Physical cash counted in the studio
                {opening.setByName ? ` · set by ${opening.setByName}` : ''} ·{' '}
                {format(parseISO(opening.updatedAt), 'MMM d, h:mm a')}
              </p>
              {opening.notes && (
                <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-400">{opening.notes}</p>
              )}
            </>
          ) : (
            <>
              <p className="text-xl font-semibold text-amber-700 dark:text-amber-400">Not set</p>
              <p className="mt-0.5 text-xs text-amber-700/80 dark:text-amber-400/80">
                {isFuture
                  ? `Count the cash on ${shortMonth} 1.`
                  : isAdmin
                    ? `Count the physical cash in the studio and record it as the base for ${monthLabel}.`
                    : 'An admin needs to record the cash count for the start of this month.'}
              </p>
            </>
          )}
          <CheckLine check={check} isFirstMonth={monthKey === OPENING_CASH_START_MONTH} />
        </div>

        {isAdmin && !editing && !isFuture && (
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="rounded-md border border-zinc-300 px-3 py-1.5 text-sm font-medium text-zinc-800 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            {opening ? 'Edit' : 'Set opening cash'}
          </button>
        )}
      </div>

      {isAdmin && editing && (
        <form action={submit} className="mt-4 flex flex-wrap items-end gap-3">
          <input type="hidden" name="month" value={monthKey} />
          <label className="flex flex-col gap-1 text-xs text-zinc-500">
            Amount (₱)
            <input
              name="amount"
              type="number"
              inputMode="decimal"
              step="0.01"
              min="0"
              required
              defaultValue={opening?.amount ?? ''}
              className="w-40 rounded-md border border-zinc-300 bg-white px-3 py-1.5 text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:ring-zinc-400"
            />
          </label>
          <label className="flex min-w-56 flex-1 flex-col gap-1 text-xs text-zinc-500">
            Note (optional)
            <input
              name="notes"
              type="text"
              maxLength={500}
              placeholder="e.g. Counted by Joel, includes ₱1,000 coins"
              defaultValue={opening?.notes ?? ''}
              className="rounded-md border border-zinc-300 bg-white px-3 py-1.5 text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:ring-zinc-400"
            />
          </label>
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={pending}
              className="rounded-md bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-zinc-700 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
            >
              {pending ? 'Saving…' : 'Save'}
            </button>
            <button
              type="button"
              onClick={() => {
                setEditing(false);
                setError(null);
              }}
              className="rounded-md px-3 py-1.5 text-sm text-zinc-500 hover:bg-zinc-200 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
            >
              Cancel
            </button>
          </div>
          {error && (
            <p role="alert" className="basis-full text-sm text-red-600 dark:text-red-400">
              {error}
            </p>
          )}
        </form>
      )}

      {/* This month's cash movement → what should be in the studio */}
      {/* Admin-only: "should be in the studio" is the expected drawer cash. */}
      {isAdmin && opening && cash.expectedClosing !== null && (
        <div className="mt-4 border-t border-zinc-200 pt-3 dark:border-zinc-800">
          <p className="mb-2 text-xs font-medium uppercase tracking-wide text-zinc-500">
            Cash in the studio {isCurrentMonth ? 'so far this month' : `during ${shortMonth}`}
          </p>
          <dl className="grid max-w-md grid-cols-[1fr_auto] gap-x-6 gap-y-1 text-sm">
            <FlowRow label="Opening cash" value={opening.amount} />
            <FlowRow label="+ Cash payments (bookings)" value={cash.flows.cashIn} />
            <FlowRow
              label="− Expenses paid in cash"
              value={-cash.flows.cashExpenses}
              tone={cash.flows.cashExpenses ? FIN.expense : undefined}
            />
            <FlowRow label="− Cash withdrawals" value={-cash.flows.withdrawals} />
            {cash.flows.advancesOut > 0 && (
              <FlowRow label="− Staff cash advances" value={-cash.flows.advancesOut} />
            )}
            {cash.flows.repayments > 0 && (
              <FlowRow label="+ Advance repayments" value={cash.flows.repayments} />
            )}
            <dt className="border-t border-zinc-200 pt-1 font-semibold text-zinc-900 dark:border-zinc-800 dark:text-zinc-100">
              {isCurrentMonth
                ? 'Should be in the studio now'
                : `Should be there at end of ${shortMonth}`}
            </dt>
            <dd className="border-t border-zinc-200 pt-1 text-right font-semibold text-zinc-900 dark:border-zinc-800 dark:text-zinc-100">
              {fmt(cash.expectedClosing)}
            </dd>
          </dl>
          <p className="mt-2 text-xs text-zinc-500">
            {isCurrentMonth
              ? `Next month's opening count will be checked against this figure.`
              : `The next month's opening count is checked against this figure.`}
          </p>
        </div>
      )}
    </div>
  );
}

function FlowRow({ label, value, tone }: { label: string; value: number; tone?: string }) {
  return (
    <>
      <dt className="text-zinc-600 dark:text-zinc-400">{label}</dt>
      <dd className={`text-right ${tone ?? 'text-zinc-800 dark:text-zinc-200'}`}>{fmt(value)}</dd>
    </>
  );
}

/** One-line result of verifying the count against last month's records. */
function CheckLine({ check, isFirstMonth }: { check: OpeningCheck; isFirstMonth: boolean }) {
  switch (check.status) {
    case 'match':
      return (
        <p className="mt-2 text-sm font-medium text-emerald-600 dark:text-emerald-400">
          ✓ Matches last month's records ({fmt(check.expected)} expected)
        </p>
      );
    case 'short':
      return (
        <p className="mt-2 text-sm font-medium text-red-600 dark:text-red-400">
          ⚠ {fmt(-check.difference)} short — last month's records say {fmt(check.expected)} should
          be here. Check for unrecorded expenses or withdrawals, or missing cash.
        </p>
      );
    case 'over':
      return (
        <p className="mt-2 text-sm font-medium text-red-600 dark:text-red-400">
          ⚠ {fmt(check.difference)} more than expected — last month's records say{' '}
          {fmt(check.expected)}. Check for cash received but not logged in Cash Income.
        </p>
      );
    case 'no-baseline':
      return isFirstMonth ? (
        <p className="mt-2 text-xs text-zinc-500">
          First tracked month — this count is the starting baseline. From next month, each opening
          count is checked against the previous month's records.
        </p>
      ) : (
        <p className="mt-2 text-xs text-amber-700 dark:text-amber-400">
          Can't verify this count: last month's opening cash was never recorded.
        </p>
      );
    default:
      return null;
  }
}
