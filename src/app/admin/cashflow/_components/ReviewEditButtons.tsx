'use client';

import { useId, useState, useTransition } from 'react';
import { reviewCashEdit } from '../edit-actions';

/**
 * Admin: approve or reject one change request, with an optional note. A stale
 * one (entry changed since) can only be rejected, and your own can only be
 * withdrawn (another admin approves it); the server enforces both.
 */
export default function ReviewEditButtons({
  requestId,
  stale = false,
  own = false,
}: {
  requestId: string;
  stale?: boolean;
  /** The viewer asked for this change. */
  own?: boolean;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, startTransition] = useTransition();
  const noteId = useId();

  const submit = (formData: FormData) => {
    setError(null);
    startTransition(async () => {
      const res = await reviewCashEdit(formData);
      if (!res.ok) setError(res.error);
    });
  };

  return (
    <form action={submit} className="flex min-w-[220px] flex-col gap-1.5">
      <input type="hidden" name="requestId" value={requestId} />
      <label htmlFor={noteId} className="sr-only">
        Note (optional)
      </label>
      <input
        id={noteId}
        name="note"
        type="text"
        maxLength={500}
        placeholder="Note to the requester (optional)"
        className="w-full rounded-md border border-zinc-200 bg-white px-2 py-1 text-xs text-zinc-900 placeholder-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:ring-zinc-400"
      />
      <div className="flex gap-1.5">
        {!stale && !own && (
          <button
            type="submit"
            name="decision"
            value="approve"
            disabled={busy}
            className="flex-1 rounded-md bg-emerald-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            Approve
          </button>
        )}
        <button
          type="submit"
          name="decision"
          value="reject"
          disabled={busy}
          className="flex-1 rounded-md border border-zinc-300 px-2.5 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-900"
        >
          {own ? 'Withdraw' : 'Reject'}
        </button>
      </div>
      {own && <p className="text-xs text-zinc-500">Your request: another admin approves it.</p>}
      {error && (
        <p role="alert" className="text-xs text-red-500">
          {error}
        </p>
      )}
    </form>
  );
}
