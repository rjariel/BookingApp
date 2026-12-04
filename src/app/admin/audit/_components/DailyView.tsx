'use client';

import { format, parseISO } from 'date-fns';
import Link from 'next/link';
import { useRef } from 'react';
import { auditDayStatus } from '@/lib/audit';
import type { AuditDay, MonthlyAuditCalendar } from '@/lib/services/reports';
import {
  AutoIcon,
  flagNote,
  fmt,
  fmtExpenses,
  issueFlag,
  SummaryStat,
  TONE,
  toneFor,
} from './shared';

export function DailyView({
  calendar,
  selectedDate,
  onSelect,
  isAdmin,
}: {
  calendar: MonthlyAuditCalendar;
  selectedDate: string | null;
  onSelect: (date: string | null) => void;
  /** Expected drawer cash is admin-only; staff count the drawer blind. */
  isAdmin: boolean;
}) {
  const detailRef = useRef<HTMLDivElement>(null);
  const selectedDay =
    calendar.weeks.flat().find((d) => d.inMonth && d.date === selectedDate) ?? null;

  const selectDay = (date: string) => {
    onSelect(date);
    detailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <>
      {/* Selected-day detail */}
      <div ref={detailRef} className="mb-5 scroll-mt-20">
        {selectedDay ? (
          <DayDetail
            day={selectedDay}
            today={calendar.today}
            isAdmin={isAdmin}
            onClose={() => onSelect(null)}
          />
        ) : (
          <p className="rounded-lg border border-dashed border-zinc-200 px-5 py-4 text-sm text-zinc-500 dark:border-zinc-800">
            Select a day in the calendar to see its income, itemized expenses, and reported EOD.
          </p>
        )}
      </div>

      {/* Calendar grid — Monday through Sunday columns, one row per week */}
      <div className="overflow-x-auto">
        <div className="min-w-[840px]">
          <div className="grid grid-cols-7 gap-2 mb-2">
            {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => (
              <p
                key={d}
                className="text-center text-xs font-medium text-zinc-500 uppercase tracking-wide"
              >
                {d}
              </p>
            ))}
          </div>
          <div className="space-y-2">
            {calendar.weeks.map((week) => (
              <div key={week[0]?.date} className="grid grid-cols-7 gap-2">
                {week.map((d) =>
                  d.inMonth ? (
                    <DayCell
                      key={d.date}
                      day={d}
                      today={calendar.today}
                      selected={d.date === selectedDate}
                      onSelect={() => selectDay(d.date)}
                    />
                  ) : (
                    <div
                      key={d.date}
                      className="rounded-lg border border-zinc-100 bg-zinc-50/50 p-2.5 opacity-50 dark:border-zinc-800/50 dark:bg-zinc-900/20"
                    >
                      <p className="text-xs font-medium text-zinc-500">{d.dayNumber}</p>
                    </div>
                  ),
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}

// Compact calendar cell: totals only. Full breakdown lives in DayDetail.
function DayCell({
  day: d,
  today,
  selected,
  onSelect,
}: {
  day: AuditDay;
  today: string;
  selected: boolean;
  onSelect: () => void;
}) {
  const status = auditDayStatus(d, today);
  const flagged = status === 'flagged';
  const missing = status === 'missing';
  const tone = selected
    ? 'border-zinc-900 ring-2 ring-zinc-900 dark:border-zinc-100 dark:ring-zinc-100'
    : flagged
      ? 'border-red-200 hover:border-red-400 dark:border-red-900 dark:hover:border-red-700'
      : missing
        ? 'border-amber-200 hover:border-amber-400 dark:border-amber-900/70 dark:hover:border-amber-700'
        : 'border-zinc-200 hover:border-zinc-400 dark:border-zinc-800 dark:hover:border-zinc-600';
  const bg = flagged
    ? 'bg-red-50/50 dark:bg-red-950/10'
    : missing
      ? 'bg-amber-50/50 dark:bg-amber-950/10'
      : 'bg-zinc-50 dark:bg-zinc-900/50';

  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      aria-label={`${format(parseISO(d.date), 'EEEE, MMMM d')}${
        flagged ? ', flagged' : missing ? ', missing EOD report' : ''
      }`}
      className={`rounded-lg border p-2.5 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-500 ${bg} ${tone}`}
    >
      <div className="mb-1.5 flex items-center justify-between gap-1">
        <span className="text-xs font-medium text-zinc-500">{d.dayNumber}</span>
        {flagged && (
          <span className="text-[11px] font-medium text-red-600 dark:text-red-400">
            ⚠ {(d.variance ?? 0) > 0 ? '+' : '−'}
            {fmt(Math.abs(d.variance ?? 0))}
          </span>
        )}
        {missing && (
          <span className="text-[11px] font-medium text-amber-700 dark:text-amber-400">No EOD</span>
        )}
      </div>
      <div className="space-y-1 text-xs">
        <Row
          label={
            <>
              <AutoIcon /> Total
            </>
          }
          value={fmt(d.income)}
          tone={toneFor(d.income, TONE.total)}
        />
        <Row label="Cash" value={fmt(d.cash)} tone={toneFor(d.cash, TONE.cash)} />
        <Row
          label="Expenses"
          value={fmtExpenses(d.expenses)}
          tone={toneFor(d.expenses, TONE.expenses)}
        />
        {d.expectedCash !== null && d.date <= today && (
          <Row label="Expected EOD" value={fmt(d.expectedCash)} tone={TONE.expected} />
        )}
        <Row
          tone={d.reported !== null ? TONE.eod : undefined}
          label="Manual EOD"
          value={d.reported !== null ? fmt(d.reported) : status === 'pending' ? 'Pending' : '—'}
        />
        {d.overpayments.length > 0 && (
          <p className="pt-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-400">
            Overpaid +{fmt(d.overpayments.reduce((sum, o) => sum + o.amount, 0))}
          </p>
        )}
      </div>
    </button>
  );
}

function Row({ label, value, tone }: { label: React.ReactNode; value: string; tone?: string }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="inline-flex items-center gap-1 text-zinc-500">{label}</span>
      <span className={`font-medium ${tone ?? 'text-zinc-800 dark:text-zinc-200'}`}>{value}</span>
    </div>
  );
}

// Full breakdown for one day, shown above the calendar.
function DayDetail({
  day: d,
  today,
  isAdmin,
  onClose,
}: {
  day: AuditDay;
  today: string;
  isAdmin: boolean;
  onClose: () => void;
}) {
  const status = auditDayStatus(d, today);
  const flagged = status === 'flagged';
  const missing = status === 'missing';
  return (
    <div
      className={`rounded-lg border px-5 py-4 ${
        flagged
          ? 'border-red-200 bg-red-50/50 dark:border-red-900 dark:bg-red-950/10'
          : missing
            ? 'border-amber-200 bg-amber-50/50 dark:border-amber-900/70 dark:bg-amber-950/10'
            : 'border-zinc-200 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900/50'
      }`}
    >
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
          {format(parseISO(d.date), 'EEEE, MMMM d, yyyy')}
        </h2>
        <button
          type="button"
          onClick={onClose}
          className="rounded-md px-2 py-1 text-xs text-zinc-500 hover:bg-zinc-200 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
        >
          Close
        </button>
      </div>

      <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        {/* Totals */}
        <div className="flex flex-wrap items-start gap-6">
          <SummaryStat label="Net sales" value={fmt(d.income - d.expenses)} bold />
          <SummaryStat
            label="Total (all modes)"
            value={fmt(d.income)}
            tone={toneFor(d.income, TONE.total)}
          />
          <SummaryStat
            label="Cash payments"
            value={fmt(d.cash)}
            tone={toneFor(d.cash, TONE.cash)}
          />
          <SummaryStat
            label="Expenses"
            value={fmtExpenses(d.expenses)}
            tone={toneFor(d.expenses, TONE.expenses)}
          />
          {isAdmin && d.date <= today && (
            <>
              <SummaryStat
                label="Start-of-day cash"
                value={d.startCash !== null ? fmt(d.startCash) : '—'}
              />
              {d.cashOut > 0 && (
                <SummaryStat
                  label="Cash paid out"
                  value={fmtExpenses(d.cashOut)}
                  tone={TONE.expenses}
                />
              )}
              {d.repayments > 0 && (
                <SummaryStat
                  label="Advance repayments"
                  value={fmt(d.repayments)}
                  tone={TONE.cash}
                />
              )}
              <SummaryStat
                label="Expected EOD"
                value={d.expectedCash !== null ? fmt(d.expectedCash) : '—'}
                tone={TONE.expected}
              />
            </>
          )}
          <SummaryStat
            tone={d.reported !== null ? TONE.eod : undefined}
            label="Manual EOD"
            value={
              d.reported !== null
                ? fmt(d.reported)
                : status === 'pending'
                  ? 'Pending'
                  : 'Not reported'
            }
          />
          <div>
            <p className="text-xs text-zinc-500 mb-0.5">EOD vs expected</p>
            {d.variance !== null ? (
              issueFlag(d.variance)
            ) : (
              <span className="text-sm text-zinc-400">—</span>
            )}
          </div>
          {flagged && (
            <p className="basis-full text-xs text-red-600/90 dark:text-red-400/80">
              {flagNote(d.variance ?? 0)}
            </p>
          )}
          {isAdmin && (
            <p className="basis-full text-xs text-zinc-500">
              Expected EOD = start-of-day cash (the previous day’s EOD, or the month’s opening count
              on the 1st) + cash payments − cash expenses, withdrawals and staff advances. GCash and
              other non-cash payments aren’t in the drawer.
            </p>
          )}
          {status === 'unverified' && (
            <p className="basis-full text-xs text-zinc-500">
              No earlier EOD report or opening cash count to start from, so this report can’t be
              checked yet.
            </p>
          )}
          {missing && (
            <p className="basis-full text-xs text-amber-700 dark:text-amber-400/90">
              Money moved this day but no end-of-day cash report was filed. Ask the staff on duty to
              submit the EOD count.
            </p>
          )}
        </div>

        {/* Itemized expenses */}
        <div>
          <p className="mb-1.5 text-xs text-zinc-500">Expense items</p>
          {d.expenseItems.length === 0 ? (
            <p className="text-sm text-zinc-400">No expenses recorded.</p>
          ) : (
            <ul className="divide-y divide-zinc-200 text-sm dark:divide-zinc-800">
              {d.expenseItems.map((item, i) => (
                <li
                  // biome-ignore lint/suspicious/noArrayIndexKey: expense items have no stable id here
                  key={`${item.type}-${i}`}
                  className="flex items-start justify-between gap-4 py-1.5"
                >
                  <div className="min-w-0">
                    <p className="text-zinc-800 dark:text-zinc-200">{item.type}</p>
                    {item.description && (
                      <p className="text-xs text-zinc-500">{item.description}</p>
                    )}
                  </div>
                  <span className="shrink-0 font-medium text-zinc-800 dark:text-zinc-200">
                    −{fmt(item.amount)}
                  </span>
                </li>
              ))}
            </ul>
          )}

          {d.overpayments.length > 0 && (
            <div className="mt-4">
              <p className="mb-1.5 text-xs text-zinc-500">Overpaid bookings</p>
              <ul className="divide-y divide-zinc-200 text-sm dark:divide-zinc-800">
                {d.overpayments.map((o) => (
                  <li key={o.bookingId} className="flex items-center justify-between gap-4 py-1.5">
                    <Link
                      href={`/admin/bookings/${o.bookingId}`}
                      className="text-zinc-800 underline-offset-2 hover:underline dark:text-zinc-200"
                    >
                      {o.client}
                    </Link>
                    <span className="shrink-0 font-medium text-amber-700 dark:text-amber-400">
                      +{fmt(o.amount)}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="mt-1 text-xs text-zinc-500">
                Collected more than the booking total (e.g. a tip). It's included in Income and
                should be in the cash count. Open the booking to see the reason.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
