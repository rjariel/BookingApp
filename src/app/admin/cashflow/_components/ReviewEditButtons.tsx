'use client';

import { useId, useState, useTransition } from 'react';
import { reviewCashEdit } from '../edit-actions';

/**
 * Admin: approve or reject one change request, with an optional note. On your
 * own request you can only withdraw it (another admin approves); a stale one
 * (entry changed since) can only be rejected. The server enforces both.
 */
export default function ReviewEditButtons({
  requestId,
  own = false,
  stale = false,
}: {
  requestId: string;
  own?: boolean;
  stale?: boolean;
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
        placeholder={own ? 'Why withdraw it? (optional)' : 'Note to the requester (optional)'}
        className="w-full rounded-md border border-zinc-200 bg-white px-2 py-1 text-xs text-zinc-900 placeholder-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:ring-zinc-400"
      />
      <div className="flex gap-1.5">
        {!own && !stale && (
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
      {error && (
        <p role="alert" className="text-xs text-red-500">
          {error}
        </p>
      )}
    </form>
  );
}
