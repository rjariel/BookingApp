'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';
import CashReportForm from '@/app/admin/cashflow/_components/CashReportForm';
import IncomeForm from '@/app/admin/cashflow/_components/IncomeForm';
import { type IncomeSourceOption, listIncomeSources } from '@/app/admin/cashflow/actions';
import type { AuditDay } from '@/lib/services/reports';
import { fmt } from './shared';

const BUTTON =
  'rounded-md border border-zinc-300 px-2.5 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800';

/**
 * Closing the day from the Audit day panel: log the day's cash income and file
 * the EOD count without leaving for Cash Flow. Same server actions and rules as
 * the Cash Flow forms (a saved EOD still changes only via Request a change).
 */
export function DayCloseForms({
  day: d,
  isAdmin,
  onSaved,
}: {
  day: AuditDay;
  isAdmin: boolean;
  onSaved: () => void;
}) {
  return (
    <div className="mt-5 grid gap-x-8 gap-y-5 border-t border-zinc-200 pt-4 md:grid-cols-2 dark:border-zinc-800">
      <CashIncomeBlock day={d} onSaved={onSaved} />
      {/* Admins file or correct the count with Edit EOD under Cash in the studio. */}
      {!isAdmin && <EodBlock day={d} onSaved={onSaved} />}
    </div>
  );
}

function CashIncomeBlock({ day: d, onSaved }: { day: AuditDay; onSaved: () => void }) {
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

function EodBlock({ day: d, onSaved }: { day: AuditDay; onSaved: () => void }) {
  const [open, setOpen] = useState(false);

  return (
    <section>
      <h3 className="mb-1.5 text-xs font-medium uppercase tracking-wide text-zinc-500">
        EOD count
      </h3>
      {d.eodEdit ? (
        <p className="text-sm text-zinc-500">Confirmed by an admin. Ask an admin to change it.</p>
      ) : d.reported !== null ? (
        <p className="text-sm text-zinc-500">
          Filed: {fmt(d.reported)}. To correct it, use{' '}
          <span className="font-medium">Request a change</span> on{' '}
          <Link
            href="/admin/cashflow"
            className="underline hover:text-zinc-900 dark:hover:text-zinc-100"
          >
            Cash Flow
          </Link>
          .
        </p>
      ) : open ? (
        <div className="rounded-md border border-zinc-200 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-950/40">
          <p className="mb-3 text-xs text-zinc-500">
            Count the cash in the drawer now and enter the total.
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
        <button type="button" onClick={() => setOpen(true)} className={BUTTON}>
          Submit EOD count
        </button>
      )}
    </section>
  );
}
