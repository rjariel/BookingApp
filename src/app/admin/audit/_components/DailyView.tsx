'use client';

import { format, parseISO } from 'date-fns';
import { CLOSING_TONE } from '@/app/admin/finances/_components/DailyClosing';
import type { CalendarClosingDay } from '@/app/admin/finances/closing-actions';
import { auditDayStatus } from '@/lib/audit';
import { type CalendarClosingStatus, CLOSING_STATUS_LABELS } from '@/lib/daily-closing';
import type { AuditDay, MonthlyAuditCalendar } from '@/lib/services/reports';
import { DayDrawer } from './DayDrawer';
import { isLive, LiveBadge } from './DayParts';
import { FIN, fmt, fmtExpenses, fmtSigned, UI } from './shared';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/**
 * Monthly calendar: each day's Daily Closing status (green approved, orange
 * needs admin review, grey not submitted, red dashed blocked); clicking a day
 * opens its audit and closing in a side drawer.
 */
export function DailyView({
  calendar,
  closings,
  selectedDate,
  onSelect,
  isAdmin,
  onSaved,
}: {
  calendar: MonthlyAuditCalendar;
  /** Daily Closing status per day ("YYYY-MM-DD"); missing = still loading. */
  closings: Record<string, CalendarClosingDay>;
  selectedDate: string | null;
  onSelect: (date: string | null) => void;
  /** Expected drawer cash and variance amounts are admin-only; staff count the drawer blind. */
  isAdmin: boolean;
  /** Refetch the month after an EOD or cash income is saved. */
  onSaved: () => void;
}) {
  const days = calendar.weeks.flat().filter((d) => d.inMonth);
  const selectedIndex = days.findIndex((d) => d.date === selectedDate);
  const selectedDay = days[selectedIndex] ?? null;
  const prevDay = selectedIndex > 0 ? days[selectedIndex - 1] : undefined;
  const nextDay = selectedIndex >= 0 ? days[selectedIndex + 1] : undefined;

  return (
    <>
      <MonthSummary days={days} closings={closings} />

      <div className="overflow-x-auto">
        <div className="min-w-[640px]">
          <div className="mb-2 grid grid-cols-7 gap-1.5">
            {WEEKDAYS.map((d) => (
              <p
                key={d}
                className={`text-center text-xs font-medium uppercase tracking-wide ${UI.muted}`}
              >
                {d}
              </p>
            ))}
          </div>
          <div className="space-y-1.5">
            {calendar.weeks.map((week) => (
              <div key={week[0]?.date} className="grid grid-cols-7 gap-1.5">
                {week.map((d) =>
                  d.inMonth ? (
                    <DayCell
                      key={d.date}
                      day={d}
                      closing={closings[d.date]}
                      today={calendar.today}
                      isAdmin={isAdmin}
                      onSelect={() => onSelect(d.date)}
                    />
                  ) : (
                    <div key={d.date} aria-hidden="true" className="min-h-[76px] rounded-md" />
                  ),
                )}
              </div>
            ))}
          </div>
        </div>
      </div>

      <Legend />

      {selectedDay && (
        // One drawer for the whole visit: Previous / Next swap the day inside it.
        <DayDrawer
          day={selectedDay}
          today={calendar.today}
          isAdmin={isAdmin}
          onClose={() => onSelect(null)}
          onSaved={onSaved}
          onPrev={prevDay ? () => onSelect(prevDay.date) : null}
          onNext={nextDay ? () => onSelect(nextDay.date) : null}
        />
      )}
    </>
  );
}

const SUMMARY: { status: CalendarClosingStatus; label: string }[] = [
  { status: 'approved', label: 'Approved' },
  { status: 'needs_review', label: 'Needs admin review' },
  { status: 'not_submitted', label: 'Not submitted' },
  { status: 'blocked', label: 'Blocked' },
];

/** Daily Closing counts for the month's days (sent back counts as needing review). */
function MonthSummary({
  days,
  closings,
}: {
  days: AuditDay[];
  closings: Record<string, CalendarClosingDay>;
}) {
  const counts: Record<string, number> = {};
  for (const d of days) {
    const raw = closings[d.date]?.status;
    const s = raw === 'rejected' ? 'needs_review' : raw;
    if (s) counts[s] = (counts[s] ?? 0) + 1;
  }
  return (
    <div className="mb-5 grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
      {SUMMARY.map((i) => {
        const n = counts[i.status] ?? 0;
        return (
          <div key={i.status} className={`${UI.card} px-3 py-2.5 sm:px-4`}>
            <p className={`flex items-center gap-1.5 text-xs ${UI.muted}`}>
              <span
                className={`size-2 rounded-full ${CLOSING_TONE[i.status].dot}`}
                aria-hidden="true"
              />
              {i.label}
            </p>
            <p className={`mt-0.5 text-xl font-semibold tabular-nums ${UI.heading}`}>{n}</p>
          </div>
        );
      })}
    </div>
  );
}

function DayCell({
  day: d,
  closing,
  today,
  isAdmin,
  onSelect,
}: {
  day: AuditDay;
  closing: CalendarClosingDay | undefined;
  today: string;
  isAdmin: boolean;
  onSelect: () => void;
}) {
  const status: CalendarClosingStatus = closing?.status ?? 'quiet';
  const tone = CLOSING_TONE[status];
  const live = isLive(d, today);
  const isToday = d.date === today;
  const quiet = status === 'quiet';
  // The cash check (admin-only amount) stays as a second line.
  const variance =
    isAdmin && auditDayStatus(d, today) === 'flagged' && d.variance !== null ? d.variance : null;

  return (
    <button
      type="button"
      onClick={onSelect}
      aria-haspopup="dialog"
      aria-label={`${format(parseISO(d.date), 'EEEE, MMMM d')}, Daily Closing: ${CLOSING_STATUS_LABELS[status]}${live ? ', live' : ''}`}
      className={`flex min-h-[76px] flex-col justify-between rounded-md border bg-white p-2 text-left transition-colors hover:border-[#172B4D]/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#172B4D] dark:bg-zinc-900 dark:hover:border-zinc-500 dark:focus-visible:ring-zinc-300 ${
        tone.border
      } ${status === 'approved' ? 'bg-[#16A36A]/[0.04]' : status === 'needs_review' ? 'bg-[#EA7A12]/[0.05]' : ''} ${
        isToday ? 'ring-1 ring-[#172B4D]/50 dark:ring-zinc-400' : ''
      }`}
    >
      <div className="flex items-center justify-between gap-1">
        <span className={`text-sm font-semibold ${quiet ? UI.muted : UI.heading}`}>
          {d.dayNumber}
        </span>
        {live && status === 'not_submitted' && <LiveBadge />}
      </div>
      <div className="mt-1 min-w-0">
        <DayMoney day={d} />
        {!quiet && (
          <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
            <span
              className={`inline-flex min-w-0 max-w-full items-center gap-1 rounded-full px-1.5 py-0.5 text-[11px] font-medium leading-none ${tone.pill}`}
            >
              <span className={`size-1.5 shrink-0 rounded-full ${tone.dot}`} aria-hidden="true" />
              <span className="truncate">{CLOSING_STATUS_LABELS[status]}</span>
            </span>
            {closing?.changedSince && <span className={`text-[11px] ${UI.muted}`}>changed</span>}
          </div>
        )}
        {variance !== null && (
          <p className="truncate text-[11px] tabular-nums text-[#D94848]">
            Cash {fmtSigned(variance)}
          </p>
        )}
      </div>
    </button>
  );
}

/**
 * The day's money on its calendar card: cash and GCash/bank received that day
 * (advances for later sessions included, as that money is in the drawer or the
 * bank), all expenses, and Total = cash + GCash/bank − expenses. ₱0 lines are
 * hidden. Cards below 1280px wide are too narrow for the lines, so they show Total only.
 */
function DayMoney({ day: d }: { day: AuditDay }) {
  if (d.cash === 0 && d.nonCash === 0 && d.expenses === 0) return null;
  const total = Math.round((d.cash + d.nonCash - d.expenses) * 100) / 100;
  const totalText = total < 0 ? `−${fmt(-total)}` : fmt(total);
  return (
    <>
      <p className={`truncate text-xs font-medium tabular-nums xl:hidden ${UI.heading}`}>
        {totalText}
      </p>
      <dl className="hidden text-[11px] tabular-nums xl:block">
        {d.cash !== 0 && <MoneyLine label="Cash" value={fmt(d.cash)} />}
        {d.nonCash !== 0 && <MoneyLine label="GCash/Bank" value={fmt(d.nonCash)} />}
        {d.expenses !== 0 && (
          <MoneyLine label="Expenses" value={fmtExpenses(d.expenses)} tone={FIN.expense} />
        )}
        <MoneyLine label="Total" value={totalText} total />
      </dl>
    </>
  );
}

function MoneyLine({
  label,
  value,
  tone,
  total,
}: {
  label: string;
  value: string;
  tone?: string;
  total?: boolean;
}) {
  return (
    <div
      className={`flex items-baseline justify-between gap-1 ${
        total ? 'mt-0.5 border-t border-slate-200 pt-0.5 text-xs dark:border-zinc-700' : ''
      }`}
    >
      <dt className={`truncate ${total ? `font-medium ${UI.heading}` : UI.muted}`}>{label}</dt>
      <dd className={`shrink-0 ${total ? 'font-semibold' : 'font-medium'} ${tone ?? UI.heading}`}>
        {value}
      </dd>
    </div>
  );
}

function Legend() {
  const shown: CalendarClosingStatus[] = ['approved', 'needs_review', 'not_submitted', 'blocked'];
  return (
    <ul className={`mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs ${UI.muted}`}>
      <li className="font-medium">Daily Closing:</li>
      {shown.map((s) => (
        <li key={s} className="flex items-center gap-1.5">
          <span className={`size-2 rounded-full ${CLOSING_TONE[s].dot}`} aria-hidden="true" />
          {CLOSING_STATUS_LABELS[s]}
        </li>
      ))}
      <li>Cash and GCash/Bank received that day (advance payments included) − expenses = Total.</li>
    </ul>
  );
}
