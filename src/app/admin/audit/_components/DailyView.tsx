'use client';

import { format, parseISO } from 'date-fns';
import Link from 'next/link';
import { useRef, useState } from 'react';
import AdvanceIcon from '@/app/admin/bookings/_components/AdvanceIcon';
import { auditDayStatus } from '@/lib/audit';
import type { AuditDay, MonthlyAuditCalendar } from '@/lib/services/reports';
import { DayCloseForms } from './DayCloseForms';
import { EodOverride } from './EodOverride';
import { AutoIcon, flagNote, fmt, fmtExpenses, issueFlag, TONE, toneFor } from './shared';

export function DailyView({
  calendar,
  selectedDate,
  onSelect,
  isAdmin,
  onSaved,
}: {
  calendar: MonthlyAuditCalendar;
  selectedDate: string | null;
  onSelect: (date: string | null) => void;
  /** Expected drawer cash is admin-only; staff count the drawer blind. */
  isAdmin: boolean;
  /** Refetch the month after an admin edits a day's EOD. */
  onSaved: () => void;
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
            onSaved={onSaved}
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
  const live = isLive(d, today);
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
        flagged ? ', flagged' : missing ? ', missing EOD report' : live ? ', live, so far' : ''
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
        {live && <LiveBadge />}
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
        <Row label="Non-cash" value={fmt(d.nonCash)} tone={toneFor(d.nonCash, TONE.nonCash)} />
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
  onSaved,
}: {
  day: AuditDay;
  today: string;
  isAdmin: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const status = auditDayStatus(d, today);
  const flagged = status === 'flagged';
  const missing = status === 'missing';
  const showDrawer = isAdmin && d.date <= today;
  const cashExpenseItems = d.expenseItems.filter((e) => e.fromDrawer);
  const otherExpenseItems = d.expenseItems.filter((e) => !e.fromDrawer);
  return (
    <div
      className={`rounded-lg border px-4 py-3 ${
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
          {isLive(d, today) && (
            <span className="ml-2 inline-flex items-center gap-2 align-middle">
              <LiveBadge />
              <span className="text-xs font-normal text-zinc-500">
                figures so far — final once the EOD is filed
              </span>
            </span>
          )}
        </h2>
        <button
          type="button"
          onClick={onClose}
          className="rounded-md px-2 py-1 text-xs text-zinc-500 hover:bg-zinc-200 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
        >
          Close
        </button>
      </div>

      <div className="mt-1 grid gap-x-8 gap-y-5 md:grid-cols-2 lg:grid-cols-4">
        {/* Sales for the day: one compact card, a row per figure */}
        <section className="self-start rounded-md border border-zinc-200 bg-white px-3 py-1 dark:border-zinc-800 dark:bg-zinc-950/40">
          <h3 className="pt-1.5 text-xs font-medium uppercase tracking-wide text-zinc-500">
            Sales
          </h3>
          <div className="divide-y divide-zinc-100 dark:divide-zinc-800">
            <SummaryRow
              label="Total paid"
              value={fmt(d.income)}
              tone={toneFor(d.income, TONE.total)}
              detail={
                d.fromEarlier >= 0.01 ? `incl. ${fmt(d.fromEarlier)} paid in advance` : undefined
              }
            />
            {d.heldForLater >= 0.01 && (
              <SummaryRow
                label="Advance for later sessions"
                value={fmt(d.heldForLater)}
                tone="text-violet-600 dark:text-violet-400"
                detail="counts on the session day"
              />
            )}
            <SummaryRow
              label="Cash received"
              value={fmt(d.cash)}
              tone={toneFor(d.cash, TONE.cash)}
            />
            <SummaryRow
              label="Non-cash received"
              value={fmt(d.nonCash)}
              tone={toneFor(d.nonCash, TONE.nonCash)}
              detail={d.nonCashByMode.map((m) => `${m.mode} ${fmt(m.amount)}`).join(' · ')}
            />
            {/* Net sales is admin-only; staff see gross sales (Total paid). */}
            {isAdmin && (
              <SummaryRow
                label="Net sales"
                value={fmt(d.income - d.expenses)}
                detail={d.expenses > 0 ? `after ${fmt(d.expenses)} expenses` : undefined}
                strong
              />
            )}
          </div>
        </section>

        <BookingPaymentList key={d.date} date={d.date} items={d.bookingPayments} total={d.income} />

        {/* Cash in the studio */}
        <section>
          <h3 className="mb-1.5 text-xs font-medium uppercase tracking-wide text-zinc-500">
            Cash in the studio
          </h3>
          <dl className="text-sm">
            {showDrawer && (
              <>
                <Line
                  label="Start of day"
                  value={d.startCash !== null ? fmt(d.startCash) : '—'}
                  hint={d.date.endsWith('-01') ? 'opening count' : 'previous EOD'}
                />
                <Line
                  label="+ Cash payments"
                  value={fmt(d.cash)}
                  tone={toneFor(d.cash, TONE.cash)}
                />
                {d.repayments > 0 && (
                  <Line label="+ Advance repayments" value={fmt(d.repayments)} tone={TONE.cash} />
                )}
              </>
            )}
            <Line
              label="− Expenses paid in cash"
              value={fmtExpenses(d.cashExpenses)}
              tone={toneFor(d.cashExpenses, TONE.expenses)}
            />
            <Line
              label="− Withdrawals"
              value={fmtExpenses(d.withdrawals)}
              tone={toneFor(d.withdrawals, TONE.expenses)}
            />
            {d.advancesOut > 0 && (
              <Line
                label="− Staff cash advances"
                value={fmtExpenses(d.advancesOut)}
                tone={TONE.expenses}
              />
            )}
            {showDrawer && (
              <Line
                label="EOD (automated)"
                value={d.expectedCash !== null ? fmt(d.expectedCash) : '—'}
                tone={TONE.expected}
                total
              />
            )}
            <Line
              label="EOD reported (manual)"
              value={
                d.reported !== null
                  ? fmt(d.reported)
                  : status === 'pending'
                    ? 'Pending'
                    : 'Not reported'
              }
              tone={d.reported !== null ? TONE.eod : undefined}
              total={!showDrawer}
            />
            <div className="flex items-center justify-between gap-4 py-1">
              <dt className="text-zinc-500">Check</dt>
              <dd>
                {d.variance !== null ? (
                  issueFlag(d.variance)
                ) : (
                  <span className="text-zinc-400">—</span>
                )}
              </dd>
            </div>
          </dl>
          {flagged && (
            <p className="mt-2 text-xs text-red-600/90 dark:text-red-400/80">
              {flagNote(d.variance ?? 0)}
            </p>
          )}
          {status === 'unverified' && (
            <p className="mt-2 text-xs text-zinc-500">
              No earlier EOD report or opening cash count to start from, so this report can’t be
              checked yet.
            </p>
          )}
          {missing && (
            <p className="mt-2 text-xs text-amber-700 dark:text-amber-400/90">
              Money moved this day but no end-of-day cash report was filed. Ask the staff on duty to
              submit the EOD count.
            </p>
          )}
          {showDrawer && (
            <p className="mt-2 text-xs text-zinc-500">
              GCash and other non-cash payments don’t go into the drawer.
            </p>
          )}
          {showDrawer && (
            <EodOverride
              key={d.date}
              date={d.date}
              reported={d.reported}
              edit={d.eodEdit}
              onSaved={onSaved}
            />
          )}
        </section>

        {/* Expenses breakdown */}
        <section>
          <h3 className="mb-1.5 flex items-baseline justify-between text-xs font-medium uppercase tracking-wide text-zinc-500">
            <span>Expenses</span>
            <span
              className={`text-sm normal-case tracking-normal ${toneFor(d.expenses, TONE.expenses)}`}
            >
              {fmtExpenses(d.expenses)}
            </span>
          </h3>
          {d.expenseItems.length === 0 ? (
            <p className="text-sm text-zinc-400">No expenses recorded.</p>
          ) : (
            <>
              <ExpenseList title="Paid in cash" items={cashExpenseItems} />
              <ExpenseList title="Paid another way" items={otherExpenseItems} />
            </>
          )}

          {d.overpayments.length > 0 && (
            <div className="mt-4">
              <h3 className="mb-1.5 text-xs font-medium uppercase tracking-wide text-zinc-500">
                Overpaid bookings
              </h3>
              <ul className="divide-y divide-zinc-200 text-sm dark:divide-zinc-800">
                {d.overpayments.map((o) => (
                  <li key={o.bookingId} className="flex items-center justify-between gap-4 py-1">
                    <Link
                      href={`/admin/bookings/${o.bookingId}`}
                      className="text-zinc-800 underline decoration-zinc-400 underline-offset-2 hover:decoration-zinc-800 dark:text-zinc-200 dark:decoration-zinc-600 dark:hover:decoration-zinc-200"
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
                Collected more than the booking total (e.g. a tip). Open the booking to see the
                reason.
              </p>
            </div>
          )}
        </section>
      </div>

      {d.date <= today && <DayCloseForms day={d} isAdmin={isAdmin} onSaved={onSaved} />}
    </div>
  );
}

/** One figure in the day's Sales card: label (+ optional detail) left, amount right. */
function SummaryRow({
  label,
  value,
  tone,
  detail,
  strong,
}: {
  label: string;
  value: string;
  tone?: string;
  detail?: string;
  strong?: boolean;
}) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-2">
      <div className="min-w-0">
        <p
          className={`text-sm ${strong ? 'font-semibold text-zinc-900 dark:text-zinc-100' : 'text-zinc-500'}`}
        >
          {label}
        </p>
        {detail && <p className="mt-0.5 truncate text-xs text-zinc-400">{detail}</p>}
      </div>
      <p
        className={`shrink-0 tabular-nums ${strong ? 'text-base font-semibold' : 'text-sm font-medium'} ${tone ?? 'text-zinc-900 dark:text-zinc-100'}`}
      >
        {value}
      </p>
    </div>
  );
}

function Line({
  label,
  value,
  tone,
  hint,
  total,
}: {
  label: string;
  value: string;
  tone?: string;
  hint?: string;
  total?: boolean;
}) {
  return (
    <div
      className={`flex items-center justify-between gap-4 py-1 ${
        total ? 'mt-1 border-t border-zinc-200 pt-2 dark:border-zinc-800' : ''
      }`}
    >
      <dt
        className={
          total
            ? 'font-medium text-zinc-800 dark:text-zinc-200'
            : 'text-zinc-600 dark:text-zinc-400'
        }
      >
        {label}
        {hint && <span className="ml-1.5 text-xs text-zinc-400">{hint}</span>}
      </dt>
      <dd className={`font-medium ${tone ?? 'text-zinc-800 dark:text-zinc-200'} `}>{value}</dd>
    </div>
  );
}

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
function BookingPaymentList({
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

function ExpenseList({ title, items }: { title: string; items: AuditDay['expenseItems'] }) {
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
function isLive(d: AuditDay, today: string): boolean {
  return d.date === today && d.reported === null;
}

function LiveBadge() {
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
