'use client';

import { format, parseISO } from 'date-fns';
import Link from 'next/link';
import { useState } from 'react';
import AdvanceIcon from '@/app/admin/bookings/_components/AdvanceIcon';
import type { AuditDay } from '@/lib/services/reports';
import { fmt, TONE, toneFor } from './shared';

// Pieces of the day breakdown, shared by the calendar and the day lightbox.

/** Bookings shown before "Show more", so the day card keeps a steady height. */
const PAID_PREVIEW_COUNT = 4;

/** Booking statuses whose money is a forfeited deposit rather than a session. */
const STATUS_NOTE: Record<string, string> = {
  cancelled: 'cancelled',
  no_show: 'no-show',
  rebooked: 'rebooked',
};

/**
 * Who paid that day, and that day's sessions paid in advance, one row per
 * booking. Each row shows what it adds to Total paid (`counted`): an advance
 * for a later session is shown greyed out with the day it counts on, and a
 * session paid in advance counts in full on its day.
 */
export function BookingPaymentList({
  date,
  items,
  total,
}: {
  /** The audit day, "YYYY-MM-DD"; a session after it means paid in advance. */
  date: string;
  items: AuditDay['bookingPayments'];
  total: number;
}) {
  const [expanded, setExpanded] = useState(false);
  const hiddenCount = Math.max(0, items.length - PAID_PREVIEW_COUNT);
  const shown = expanded ? items : items.slice(0, PAID_PREVIEW_COUNT);
  return (
    <section>
      <h3 className="mb-1.5 flex items-baseline justify-between text-xs font-medium uppercase tracking-wide text-zinc-500">
        <span>Bookings paid</span>
        {items.length > 0 && (
          <span className="normal-case tracking-normal">
            {items.length} booking{items.length === 1 ? '' : 's'}
          </span>
        )}
      </h3>
      {items.length === 0 ? (
        <p className="text-sm text-zinc-400">No booking payments this day.</p>
      ) : (
        <ul
          id={`paid-list-${date}`}
          className="divide-y divide-zinc-200 text-sm dark:divide-zinc-800"
        >
          {shown.map((b) => (
            <li key={b.bookingId} className="flex items-start justify-between gap-4 py-1">
              <div className="min-w-0">
                <p className="flex min-w-0 items-center gap-1.5">
                  {b.sessionDate > date && (
                    <AdvanceIcon
                      label={`Advance booking: session ${format(parseISO(b.sessionDate), 'EEE, MMM d')}`}
                    />
                  )}
                  <Link
                    href={`/admin/bookings/${b.bookingId}`}
                    title={b.client}
                    className="min-w-0 truncate text-zinc-800 underline decoration-zinc-400 underline-offset-2 hover:decoration-zinc-800 dark:text-zinc-200 dark:decoration-zinc-600 dark:hover:decoration-zinc-200"
                  >
                    {b.client}
                  </Link>
                  <BalanceDuePill booking={b} date={date} />
                </p>
                <p className="truncate text-xs text-zinc-500">
                  {b.packageName}
                  <span className="ml-1.5 text-zinc-400">
                    ·{' '}
                    {b.sessionOnly
                      ? 'session today, paid in advance'
                      : b.byMode.some((m) => m.amount < 0)
                        ? b.byMode
                            .map(
                              (m) =>
                                `${m.mode} ${m.amount < 0 ? '−' : '+'}${fmt(Math.abs(m.amount))}`,
                            )
                            .join(' · ')
                        : b.modes.join(', ')}
                  </span>
                  {b.sessionDate > date && (
                    <span className="ml-1.5 text-violet-600 dark:text-violet-400">
                      · for {format(parseISO(b.sessionDate), 'MMM d')}
                    </span>
                  )}
                  {STATUS_NOTE[b.status] && (
                    <span className="ml-1.5 text-red-600 dark:text-red-400">
                      · {STATUS_NOTE[b.status]}
                    </span>
                  )}
                </p>
              </div>
              <div className="shrink-0 text-right">
                {b.sessionDate > date ? (
                  <>
                    <p className="font-medium text-zinc-400 dark:text-zinc-500">{fmt(b.amount)}</p>
                    <p className="text-xs text-violet-600 dark:text-violet-400">
                      counts on {format(parseISO(b.sessionDate), 'MMM d')}
                    </p>
                  </>
                ) : (
                  <p className="font-medium text-zinc-800 dark:text-zinc-200">{fmt(b.counted)}</p>
                )}
                {!b.sessionOnly && b.sessionDate === date && b.paidBefore >= 0.01 && (
                  <p className="text-xs text-zinc-500">{fmt(b.amount)} paid today</p>
                )}
                <BalanceNote booking={b} date={date} />
                <EarlierPayments payments={b.earlierPayments} />
              </div>
            </li>
          ))}
          {hiddenCount > 0 && (
            <li className="py-1.5">
              <button
                type="button"
                onClick={() => setExpanded((v) => !v)}
                aria-expanded={expanded}
                aria-controls={`paid-list-${date}`}
                className="text-xs font-medium text-blue-600 hover:text-blue-700 dark:text-blue-400 dark:hover:text-blue-300"
              >
                {expanded
                  ? 'Show fewer'
                  : `Show ${hiddenCount} more booking${hiddenCount === 1 ? '' : 's'}`}
              </button>
            </li>
          )}
          <li className="flex items-center justify-between gap-4 pt-2 font-medium text-zinc-800 dark:text-zinc-200">
            <span>Total paid</span>
            <span className={toneFor(total, TONE.total)}>{fmt(total)}</span>
          </li>
        </ul>
      )}
    </section>
  );
}

/** What a partial payment left: the balance as of that day, or that it settled one. */
function BalanceNote({
  booking: b,
  date,
}: {
  booking: AuditDay['bookingPayments'][number];
  date: string;
}) {
  if (b.sessionOnly || hasBalanceDuePill(b, date)) return null;
  if (Math.abs(b.amount - b.bookingTotal) < 0.01) return null;
  if (b.balanceAfter >= 0.01) {
    return (
      <p className="text-xs text-amber-700 dark:text-amber-400/90">{fmt(b.balanceAfter)} balance</p>
    );
  }
  if (b.paidBefore >= 0.01 && b.sessionDate !== date) {
    return <p className="text-xs text-zinc-500">final payment of {fmt(b.bookingTotal)}</p>;
  }
  return null;
}

/** Shoot day, with a deposit paid on an earlier day and money still owed. */
function hasBalanceDuePill(b: AuditDay['bookingPayments'][number], date: string): boolean {
  return b.sessionDate === date && b.paidBefore >= 0.01 && b.balanceAfter >= 0.01;
}

/** Hard-to-miss reminder to collect the rest of an advance deposit at the door. */
function BalanceDuePill({
  booking: b,
  date,
}: {
  booking: AuditDay['bookingPayments'][number];
  date: string;
}) {
  if (!hasBalanceDuePill(b, date)) return null;
  return (
    <span className="shrink-0 whitespace-nowrap rounded-full bg-amber-500 px-2 py-0.5 text-[11px] font-semibold text-white">
      Balance due {fmt(b.balanceAfter)}
    </span>
  );
}

/** When the rest was paid (e.g. the deposit), so a balance payment traces back. */
function EarlierPayments({
  payments,
}: {
  payments: AuditDay['bookingPayments'][number]['earlierPayments'];
}) {
  if (payments.length === 0) return null;
  return (
    <>
      {payments.map((p) => (
        <p key={p.date} className="text-xs text-zinc-500">
          {fmt(p.amount)} paid {format(parseISO(p.date), 'EEE, MMM d')} ({p.modes.join(', ')})
        </p>
      ))}
    </>
  );
}

export function ExpenseList({ title, items }: { title: string; items: AuditDay['expenseItems'] }) {
  if (items.length === 0) return null;
  return (
    <div className="mb-3">
      <p className="mb-1 text-xs text-zinc-500">{title}</p>
      <ul className="divide-y divide-zinc-200 text-sm dark:divide-zinc-800">
        {items.map((item, i) => (
          <li
            // biome-ignore lint/suspicious/noArrayIndexKey: expense items have no stable id here
            key={`${item.type}-${i}`}
            className="flex items-start justify-between gap-4 py-1"
          >
            <div className="min-w-0">
              <p className="text-zinc-800 dark:text-zinc-200">
                {item.type}
                {!item.fromDrawer && item.mode && (
                  <span className="ml-1.5 text-xs text-zinc-500">{item.mode}</span>
                )}
              </p>
              {item.description && <p className="text-xs text-zinc-500">{item.description}</p>}
            </div>
            <span className="shrink-0 font-medium text-rose-600 dark:text-rose-400">
              −{fmt(item.amount)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Today, before the EOD is filed: the figures are still growing. */
export function isLive(d: AuditDay, today: string): boolean {
  return d.date === today && d.reported === null;
}

export function LiveBadge() {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400">
      <span className="relative flex size-1.5">
        <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-500 opacity-60 motion-reduce:hidden" />
        <span className="relative inline-flex size-1.5 rounded-full bg-emerald-500" />
      </span>
      Live
    </span>
  );
}
