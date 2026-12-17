'use client';

import { format, parseISO } from 'date-fns';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import DateField from '@/components/DateField';
import { DailyClosing } from '../_components/DailyClosing';
import { listClosingsToReview } from '../closing-actions';

function shift(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y ?? 0, (m ?? 1) - 1, (d ?? 1) + days)).toISOString().slice(0, 10);
}

/**
 * Finance → Daily Closing: one business day at a time (`?date=`, default
 * today). Staff check and submit; admins also see closings waiting for review.
 */
export default function DailyClosingTab({
  date,
  today,
  isAdmin,
  canAudit,
}: {
  date: string;
  today: string;
  isAdmin: boolean;
  canAudit: boolean;
}) {
  const router = useRouter();
  const [toReview, setToReview] = useState<{ date: string; submittedBy: string | null }[]>([]);
  const [reload, setReload] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reload is a refetch trigger
  useEffect(() => {
    if (!isAdmin) return;
    listClosingsToReview()
      .then(setToReview)
      .catch(() => setToReview([]));
  }, [isAdmin, reload]);

  const go = (d: string) => router.push(`/admin/finances?tab=closing&date=${d}`, { scroll: false });
  const changed = useCallback(() => {
    setReload((n) => n + 1);
    router.refresh();
  }, [router]);

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_260px]">
      <div className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => go(shift(date, -1))}
            aria-label="Previous day"
            className="rounded-md border border-slate-300 px-2.5 py-1.5 text-sm dark:border-zinc-700"
          >
            ‹
          </button>
          <DateField
            value={date}
            max={today}
            onChange={(v) => v && go(v)}
            aria-label="Business date"
            required
            className="rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-900"
          />
          <button
            type="button"
            onClick={() => go(shift(date, 1))}
            disabled={date >= today}
            aria-label="Next day"
            className="rounded-md border border-slate-300 px-2.5 py-1.5 text-sm disabled:opacity-40 dark:border-zinc-700"
          >
            ›
          </button>
          {date !== today && (
            <button type="button" onClick={() => go(today)} className="text-sm underline">
              Today
            </button>
          )}
          {canAudit && (
            <Link href="/admin/audit" className="ml-auto text-sm text-zinc-500 underline">
              Audit calendar
            </Link>
          )}
        </div>
        <DailyClosing key={date} date={date} onChanged={changed} showSettings={isAdmin} />
      </div>

      {isAdmin && (
        <aside className="space-y-2">
          <h2 className="text-sm font-semibold text-zinc-800 dark:text-zinc-200">
            Needs admin review ({toReview.length})
          </h2>
          {toReview.length === 0 ? (
            <p className="text-sm text-zinc-400">Nothing waiting.</p>
          ) : (
            <ul className="space-y-1">
              {toReview.map((r) => (
                <li key={r.date}>
                  <button
                    type="button"
                    onClick={() => go(r.date)}
                    className={`w-full rounded-md border px-3 py-2 text-left text-sm ${
                      r.date === date
                        ? 'border-[#EA7A12] bg-[#EA7A12]/10'
                        : 'border-slate-200 hover:bg-slate-50 dark:border-zinc-800 dark:hover:bg-zinc-900'
                    }`}
                  >
                    <span className="font-medium">{format(parseISO(r.date), 'EEE, MMM d')}</span>
                    <span className="block text-xs text-zinc-500">by {r.submittedBy ?? '—'}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </aside>
      )}
    </div>
  );
}
