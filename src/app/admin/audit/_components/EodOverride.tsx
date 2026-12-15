'use client';

import { format, parseISO } from 'date-fns';
import { useState, useTransition } from 'react';
import type { AuditEodEdit } from '@/lib/services/reports';
import { overrideDayEod } from '../actions';
import { fmt, fmtSigned, UI, varianceClasses } from './shared';

const INPUT =
  'rounded-md border border-zinc-300 bg-white px-3 py-1.5 text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:ring-zinc-400';

/**
 * Admin-only: correct a day's EOD cash count after auditing it with the staff
 * (or file it when staff never did). Shows who changed it, from what, and why.
 */
export function EodOverride({
  date,
  reported,
  expected,
  edit,
  onSaved,
}: {
  date: string;
  reported: number | null;
  /** Cash the records say the drawer should hold; shown with a live variance as the admin types. */
  expected: number | null;
  edit: AuditEodEdit | null;
  onSaved: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [amount, setAmount] = useState(reported === null ? '' : String(reported));
  const typed = amount.trim() === '' ? null : Number(amount);
  const liveVariance =
    expected !== null && typed !== null && Number.isFinite(typed)
      ? Math.round((typed - expected) * 100) / 100
      : null;

  const submit = (formData: FormData) => {
    setError(null);
    startTransition(async () => {
      const res = await overrideDayEod(formData);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setEditing(false);
      onSaved();
    });
  };

  return (
    <div className="mt-3">
      {edit && (
        <p className="mb-2 rounded-md border border-sky-200 bg-sky-50 px-2.5 py-1.5 text-xs text-sky-900 dark:border-sky-900 dark:bg-sky-950/30 dark:text-sky-200">
          <span className="font-medium">
            {edit.originalAmount !== null
              ? `Corrected from ${fmt(edit.originalAmount)} (staff count)`
              : 'Filed by admin (no staff count)'}
          </span>
          {edit.editedBy ? ` by ${edit.editedBy}` : ''}
          {edit.editedAt ? ` · ${format(parseISO(edit.editedAt), 'MMM d, h:mm a')}` : ''}
          {edit.reason && (
            <span className="block text-sky-800/80 dark:text-sky-300/80">“{edit.reason}”</span>
          )}
        </p>
      )}

      {!editing ? (
        <button
          type="button"
          onClick={() => setEditing(true)}
          className={reported === null ? UI.primaryButton : UI.secondaryButton}
        >
          {reported === null ? 'Enter EOD' : 'Edit EOD'}
        </button>
      ) : (
        <form action={submit} className="flex flex-col gap-2">
          <input type="hidden" name="date" value={date} />
          <p className={`text-sm font-medium ${UI.heading}`}>
            EOD for {format(parseISO(date), 'EEE, MMM d, yyyy')}
          </p>
          <label className="flex flex-col gap-1 text-xs text-zinc-500">
            Confirmed EOD cash (₱)
            <input
              name="amount"
              type="number"
              inputMode="decimal"
              step="0.01"
              min="0"
              required
              defaultValue={reported ?? ''}
              onChange={(e) => setAmount(e.target.value)}
              className={`w-40 ${INPUT}`}
            />
          </label>
          {expected !== null && (
            <p className="text-xs text-zinc-500" aria-live="polite">
              Expected {fmt(expected)}
              {liveVariance !== null && (
                <>
                  {' · '}
                  <span className={`font-medium ${varianceClasses(liveVariance).text}`}>
                    Variance {fmtSigned(liveVariance)}
                  </span>
                </>
              )}
            </p>
          )}
          <label className="flex flex-col gap-1 text-xs text-zinc-500">
            Reason (required)
            <input
              name="reason"
              type="text"
              required
              minLength={3}
              maxLength={500}
              placeholder="e.g. Typo, confirmed with Joel"
              className={INPUT}
            />
          </label>
          <p className="text-xs text-zinc-500">
            Staff can’t change this day’s EOD after you save. The staff’s first count is kept.
          </p>
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={pending}
              className="rounded-md bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-zinc-700 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
            >
              {pending ? 'Saving…' : 'Save EOD'}
            </button>
            <button
              type="button"
              onClick={() => {
                setEditing(false);
                setError(null);
                setAmount(reported === null ? '' : String(reported));
              }}
              className="rounded-md px-3 py-1.5 text-sm text-zinc-500 hover:bg-zinc-200 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
            >
              Cancel
            </button>
          </div>
          {error && (
            <p role="alert" className="text-sm text-red-600 dark:text-red-400">
              {error}
            </p>
          )}
        </form>
      )}
    </div>
  );
}
