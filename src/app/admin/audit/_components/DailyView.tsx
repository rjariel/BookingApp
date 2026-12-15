'use client';

import { format, parseISO } from 'date-fns';
import { type AuditDayStatus, auditDayStatus } from '@/lib/audit';
import type { AuditDay, MonthlyAuditCalendar } from '@/lib/services/reports';
import { DayDrawer } from './DayDrawer';
import { isLive, LiveBadge } from './DayParts';
import { fmt, fmtSigned, STATUS_META, statusClasses, UI } from './shared';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** Monthly calendar: a status per day; clicking a day opens its audit in a side drawer. */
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
      <MonthSummary days={days} today={calendar.today} />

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

/** Balanced / discrepancy / missing-EOD counts for the month, from the day statuses. */
function MonthSummary({ days, today }: { days: AuditDay[]; today: string }) {
  const counts = { ok: 0, flagged: 0, missing: 0 };
  for (const d of days) {
    const s = auditDayStatus(d, today);
    if (s === 'ok' || s === 'flagged' || s === 'missing') counts[s] += 1;
  }
  const items: { status: AuditDayStatus; label: string; count: number }[] = [
    { status: 'ok', label: 'Balanced days', count: counts.ok },
    { status: 'flagged', label: 'Discrepancies', count: counts.flagged },
    { status: 'missing', label: 'Missing EOD', count: counts.missing },
  ];
  return (
    <div className="mb-5 grid grid-cols-3 gap-2 sm:gap-3">
      {items.map((i) => {
        const c = statusClasses(i.status);
        return (
          <div key={i.status} className={`${UI.card} px-3 py-2.5 sm:px-4`}>
            <p className={`flex items-center gap-1.5 text-xs ${UI.muted}`}>
              <span className={`size-2 rounded-full ${c.dot}`} aria-hidden="true" />
              {i.label}
            </p>
            <p
              className={`mt-0.5 text-xl font-semibold tabular-nums ${
                i.count > 0 && i.status !== 'ok' ? c.text : UI.heading
              }`}
            >
              {i.count}
            </p>
          </div>
        );
      })}
    </div>
  );
}

function DayCell({
  day: d,
  today,
  isAdmin,
  onSelect,
}: {
  day: AuditDay;
  today: string;
  isAdmin: boolean;
  onSelect: () => void;
}) {
  const status = auditDayStatus(d, today);
  const meta = STATUS_META[status];
  const c = statusClasses(status);
  const live = isLive(d, today);
  const isToday = d.date === today;
  const quiet = status === 'idle' || status === 'upcoming';
  const showVariance = isAdmin && status === 'flagged' && d.variance !== null;

  return (
    <button
      type="button"
      onClick={onSelect}
      aria-haspopup="dialog"
      aria-label={`${format(parseISO(d.date), 'EEEE, MMMM d')}, ${live ? 'live, so far' : meta.label}`}
      className={`flex min-h-[76px] flex-col justify-between rounded-md border bg-white p-2 text-left transition-colors hover:border-[#172B4D]/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#172B4D] dark:bg-zinc-900 dark:hover:border-zinc-500 dark:focus-visible:ring-zinc-300 ${
        quiet ? 'border-slate-200 dark:border-zinc-800' : c.border
      } ${isToday ? 'ring-1 ring-[#172B4D]/50 dark:ring-zinc-400' : ''}`}
    >
      <div className="flex items-center justify-between gap-1">
        <span className={`text-sm font-semibold ${quiet ? UI.muted : UI.heading}`}>
          {d.dayNumber}
        </span>
        {live ? (
          <LiveBadge />
        ) : (
          !quiet && <span className={`size-2 shrink-0 rounded-full ${c.dot}`} aria-hidden="true" />
        )}
      </div>
      <div className="mt-1 min-w-0">
        {d.income !== 0 && (
          <p className={`truncate text-xs font-medium tabular-nums ${UI.heading}`}>
            {fmt(d.income)}
          </p>
        )}
        {!quiet && !live && (
          <p className={`truncate text-[11px] font-medium ${c.text}`}>
            {showVariance ? fmtSigned(d.variance ?? 0) : meta.label}
          </p>
        )}
      </div>
    </button>
  );
}

function Legend() {
  const shown: AuditDayStatus[] = ['ok', 'pending', 'flagged', 'idle'];
  const label: Partial<Record<AuditDayStatus, string>> = {
    ok: 'Balanced',
    pending: 'Missing EOD / pending',
    flagged: 'Discrepancy',
    idle: 'No activity',
  };
  return (
    <ul className={`mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs ${UI.muted}`}>
      {shown.map((s) => (
        <li key={s} className="flex items-center gap-1.5">
          <span className={`size-2 rounded-full ${statusClasses(s).dot}`} aria-hidden="true" />
          {label[s]}
        </li>
      ))}
      <li>Total is every booking payment that day (cash, GCash and others).</li>
    </ul>
  );
}
