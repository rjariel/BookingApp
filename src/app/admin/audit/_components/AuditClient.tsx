'use client';

import { useEffect, useState } from 'react';
import { type CalendarClosingDay, getClosingCalendar } from '@/app/admin/finances/closing-actions';
import {
  type AuditMonthSummary,
  getAuditMonthSummaries,
  getMonthlyAuditCalendar,
  type MonthlyAuditCalendar,
} from '@/lib/services/reports';
import { DailyView } from './DailyView';
import { MonthlyView } from './MonthlyView';
import { OpeningCash } from './OpeningCash';
import { AutoIcon, PeriodSummary, UI } from './shared';
import { WeeklyView } from './WeeklyView';

type View = 'daily' | 'weekly' | 'monthly';
const VIEWS: { id: View; label: string }[] = [
  { id: 'daily', label: 'Daily' },
  { id: 'weekly', label: 'Weekly' },
  { id: 'monthly', label: 'Monthly' },
];

// Last 12 months (current first), for the month dropdown.
function recentMonthOptions(): { year: number; month: number; label: string }[] {
  const now = new Date();
  const fmt = new Intl.DateTimeFormat('en-PH', { month: 'long', year: 'numeric' });
  return Array.from({ length: 12 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    return { year: d.getFullYear(), month: d.getMonth() + 1, label: fmt.format(d) };
  });
}

export function AuditClient({ isAdmin }: { isAdmin: boolean }) {
  const today = new Date();
  const monthOptions = recentMonthOptions();
  const [view, setView] = useState<View>('daily');
  const [auditPeriod, setAuditPeriod] = useState(
    () => `${today.getFullYear()}-${today.getMonth() + 1}`,
  );
  const [calendar, setCalendar] = useState<MonthlyAuditCalendar | null>(null);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [months, setMonths] = useState<AuditMonthSummary[] | null>(null);
  // Bumped after saving opening cash, to refetch the month.
  const [reloadKey, setReloadKey] = useState(0);
  const [loadError, setLoadError] = useState(false);
  // Daily Closing status per day (status only, no amounts), refetched with the month.
  const [closings, setClosings] = useState<Record<string, CalendarClosingDay>>({});

  // biome-ignore lint/correctness/useExhaustiveDependencies: reloadKey is a refetch trigger (bumped after saving opening cash)
  useEffect(() => {
    const [y, m] = auditPeriod.split('-').map(Number);
    if (!y || !m) return;
    setLoadError(false);
    getMonthlyAuditCalendar(y, m)
      .then((cal) => {
        setCalendar((prev) => {
          // A new month starts with no day open (the day opens in a lightbox);
          // a reload after a save keeps the open day.
          if (!prev || prev.year !== cal.year || prev.month !== cal.month) {
            setSelectedDate(null);
          }
          return cal;
        });
      })
      .catch(() => setLoadError(true));
    getClosingCalendar(y, m)
      .then(setClosings)
      .catch(() => setClosings({}));
  }, [auditPeriod, reloadKey]);

  // Monthly summaries are only fetched the first time the Monthly tab opens.
  useEffect(() => {
    if (view === 'monthly' && !months) {
      getAuditMonthSummaries(12)
        .then(setMonths)
        .catch(() => setLoadError(true));
    }
  }, [view, months]);

  const openWeek = (date: string) => {
    setSelectedDate(date);
    setView('daily');
  };

  const openMonth = (year: number, month: number) => {
    setAuditPeriod(`${year}-${month}`);
    setView('daily');
  };

  return (
    <div className={`min-h-full space-y-6 p-4 sm:p-6 ${UI.page}`}>
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200 pb-4 dark:border-zinc-800">
        <h1 className={`text-3xl font-semibold ${UI.heading}`}>Audit</h1>
        <div className="flex flex-wrap items-center gap-3">
          <div
            role="tablist"
            aria-label="Audit period"
            className="inline-flex rounded-md border border-zinc-200 p-0.5 dark:border-zinc-700"
          >
            {VIEWS.map((v) => (
              <button
                key={v.id}
                type="button"
                role="tab"
                aria-selected={view === v.id}
                onClick={() => setView(v.id)}
                className={`rounded px-3 py-1 text-sm font-medium transition-colors ${
                  view === v.id
                    ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900'
                    : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                }`}
              >
                {v.label}
              </button>
            ))}
          </div>
          <select
            value={auditPeriod}
            onChange={(e) => setAuditPeriod(e.target.value)}
            aria-label="Audit month"
            className="rounded-md border border-zinc-200 bg-white px-3 py-1.5 text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:ring-zinc-400"
          >
            {monthOptions.map((o) => (
              <option key={`${o.year}-${o.month}`} value={`${o.year}-${o.month}`}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className={`${UI.card} p-4 sm:p-6`}>
        {/* The calendar has its own legend; the full explanation stays on Weekly and Monthly. */}
        <p className={`mb-4 text-xs text-zinc-500 ${view === 'daily' ? 'hidden' : ''}`}>
          <AutoIcon className="mr-0.5" /> Total is every booking payment that day, auto-computed
          (cash, GCash and other methods); Cash is the part paid in cash; GCash / Bank Transfer is
          the rest (GCash, BDO, BPI and other banks). Expenses includes every Expenses-module entry
          (Shopee, salary, utilities, etc.). Manual EOD is the cash amount staff report at closing.
          {isAdmin && ' Net sales = Total − Expenses.'} A day is{' '}
          <span className="text-red-500">flagged</span> when its Manual EOD doesn't match the cash
          the records say should be in the drawer, and{' '}
          <span className="text-amber-600">missing EOD</span> when money moved but no report was
          filed.
        </p>

        {loadError ? (
          <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
            <span className="text-red-600 dark:text-red-400">
              Couldn't load the audit. The database may be waking up — try again.
            </span>
            <button
              type="button"
              onClick={() => {
                setMonths(null);
                setReloadKey((k) => k + 1);
              }}
              className="rounded-md border border-zinc-300 px-3 py-1 font-medium text-zinc-800 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              Retry
            </button>
          </div>
        ) : view === 'monthly' ? (
          // Monthly: the selected month's cash and totals, then the last 12 months.
          <>
            {calendar && (
              <div className="mb-5 space-y-3">
                <OpeningCash
                  key={`${calendar.year}-${calendar.month}`}
                  year={calendar.year}
                  month={calendar.month}
                  monthLabel={calendar.monthLabel}
                  today={calendar.today}
                  cash={calendar.cash}
                  isAdmin={isAdmin}
                  onSaved={() => {
                    setReloadKey((k) => k + 1);
                    setMonths(null);
                  }}
                />
                <PeriodSummary
                  title={`${calendar.monthLabel} total`}
                  summary={calendar.totals}
                  showNet={isAdmin}
                />
              </div>
            )}
            <MonthlyView months={months} onOpenMonth={openMonth} showNet={isAdmin} />
          </>
        ) : !calendar ? (
          <p className="text-sm text-zinc-400">Loading…</p>
        ) : // Daily and weekly show only their own figures; month-level cash lives under Monthly.

        view === 'daily' ? (
          <DailyView
            calendar={calendar}
            closings={closings}
            selectedDate={selectedDate}
            onSelect={setSelectedDate}
            isAdmin={isAdmin}
            onSaved={() => {
              setReloadKey((k) => k + 1);
              setMonths(null);
            }}
          />
        ) : (
          <WeeklyView calendar={calendar} onOpenWeek={openWeek} showNet={isAdmin} />
        )}
      </div>
    </div>
  );
}
