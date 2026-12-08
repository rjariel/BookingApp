'use client';

import { startTransition, useActionState, useState } from 'react';
import { saveOnlineBooking } from '../actions';

export function OnlineBookingForm({ enabled }: { enabled: boolean }) {
  const [state, action, pending] = useActionState(saveOnlineBooking, undefined);
  // Submitted via onSubmit (not `action`) so React doesn't reset the form after a
  // failed save and flip the switch back.
  const [on, setOn] = useState(enabled);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        startTransition(() => action(fd));
      }}
      className="space-y-5"
    >
      <div className="space-y-4 rounded-lg border border-zinc-200 p-5 dark:border-zinc-700">
        <label className="flex items-start gap-3">
          <input
            type="checkbox"
            name="enabled"
            checked={on}
            onChange={(e) => setOn(e.target.checked)}
            className="mt-0.5 size-4 accent-zinc-900 dark:accent-zinc-100"
          />
          <span>
            <span className="block text-sm font-medium text-zinc-800 dark:text-zinc-200">
              Accept online bookings
            </span>
            <span className="block text-xs text-zinc-500">
              Clients can book on the public page and upload their GCash receipt. Requests come in
              as Pending and hold their slot until staff verify the receipt or cancel.
            </span>
          </span>
        </label>

        {state?.error && <p className="text-sm text-red-600 dark:text-red-400">{state.error}</p>}
      </div>

      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={pending}
          className="rounded-md bg-zinc-900 px-4 py-1.5 text-sm text-white transition-colors hover:bg-zinc-700 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
        >
          {pending ? 'Saving…' : 'Save'}
        </button>
        {state?.ok && (
          <span className="text-sm text-emerald-600 dark:text-emerald-400">Saved ✓</span>
        )}
      </div>
    </form>
  );
}
