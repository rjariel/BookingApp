'use client';

import { format, parseISO } from 'date-fns';
import Link from 'next/link';
import { useState, useTransition } from 'react';
import CashReportForm from '@/app/admin/cashflow/_components/CashReportForm';
import IncomeForm from '@/app/admin/cashflow/_components/IncomeForm';
import { type IncomeSourceOption, listIncomeSources } from '@/app/admin/cashflow/actions';
import type { AuditDay } from '@/lib/services/reports';
import { fmt, UI } from './shared';

const BUTTON =
  'rounded-md border border-zinc-300 px-2.5 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800';

// Day forms used by the Audit day lightbox: the day's cash income and the
// staff EOD count. Same server actions and rules as the Cash Flow forms
// (a saved EOD still changes only via Request a change).

export function CashIncomeBlock({ day: d, onSaved }: { day: AuditDay; onSaved: () => void }) {
  const [sources, setSources] = useState<IncomeSourceOption[] | null>(null);
  const [loading, startLoading] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const recorded = d.cashIncomeRecorded;
  const diff = Math.round((recorded - d.cash) * 100) / 100;

  const open = () => {
    setError(null);
    startLoading(async () => {
      try {
        setSources(await listIncomeSources(d.date));
      } catch {
        setError('Could not load this day’s bookings. Try again.');
      }
    });
  };

  return (
    <section>
      <h3 className="mb-1.5 text-xs font-medium uppercase tracking-wide text-zinc-500">
        Cash income
      </h3>
      <dl className="text-sm">
        <div className="flex items-center justify-between gap-4 py-1">
          <dt className="text-zinc-500">Recorded on Cash Flow</dt>
          <dd className="font-medium text-zinc-800 dark:text-zinc-200">{fmt(recorded)}</dd>
        </div>
        <div className="flex items-center justify-between gap-4 py-1">
          <dt className="text-zinc-500">Cash on bookings</dt>
          <dd className="font-medium text-zinc-800 dark:text-zinc-200">{fmt(d.cash)}</dd>
        </div>
      </dl>
      {recorded === 0 && d.cash === 0 ? null : diff === 0 ? (
        <p className="mt-1 text-xs text-emerald-700 dark:text-emerald-400">
          ✓ Matches the bookings
        </p>
      ) : (
        <p className="mt-1 text-xs text-amber-700 dark:text-amber-400/90">
          {recorded === 0
            ? 'No cash income recorded yet for this day.'
            : `${fmt(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'} than the cash on bookings. Check for a missing or mistyped entry.`}
        </p>
      )}

      <div className="mt-3">
        {sources === null ? (
          <button type="button" onClick={open} disabled={loading} className={BUTTON}>
            {loading ? 'Loading…' : 'Record cash income'}
          </button>
        ) : (
          <div className="rounded-md border border-zinc-200 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-950/40">
            <IncomeForm
              key={d.date}
              defaultDate={d.date}
              initialSources={sources}
              lockDate
              onSaved={onSaved}
            />
            <button
              type="button"
              onClick={() => setSources(null)}
              className="mt-2 text-xs text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100"
            >
              Close form
            </button>
          </div>
        )}
        {error && (
          <p role="alert" className="mt-2 text-xs text-red-600 dark:text-red-400">
            {error}
          </p>
        )}
      </div>
    </section>
  );
}

/** Staff: Enter EOD for the day, or how to change one already filed. */
export function StaffEodBlock({ day: d, onSaved }: { day: AuditDay; onSaved: () => void }) {
  const [open, setOpen] = useState(false);

  return (
    <div>
      {d.eodEdit ? (
        <p className="text-sm text-zinc-500">Confirmed by an admin. Ask an admin to change it.</p>
      ) : d.reported !== null ? (
        <p className={`text-sm ${UI.muted}`}>
          Reported: <span className={`font-medium ${UI.heading}`}>{fmt(d.reported)}</span>. To
          correct it, use <span className="font-medium">Edit</span> on it in{' '}
          <Link
            href="/admin/finances?tab=transactions&type=eod"
            className="underline hover:text-zinc-900 dark:hover:text-zinc-100"
          >
            Finance → Transactions
          </Link>
          .
        </p>
      ) : open ? (
        <div className="rounded-md border border-slate-200 p-3 dark:border-zinc-800">
          <p className={`text-sm font-medium ${UI.heading}`}>
            EOD for {format(parseISO(d.date), 'EEE, MMM d, yyyy')}
          </p>
          <p className={`mb-3 text-xs ${UI.muted}`}>
            Count all the cash in the drawer and enter the total.
          </p>
          <CashReportForm key={d.date} defaultDate={d.date} onSaved={onSaved} />
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="mt-2 text-xs text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100"
          >
            Close form
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <span className={`text-sm ${UI.muted}`}>No EOD filed for this day yet.</span>
          <button type="button" onClick={() => setOpen(true)} className={UI.primaryButton}>
            Enter EOD
          </button>
        </div>
      )}
    </div>
  );
}
