'use client';

import Link from 'next/link';
import { useActionState, useEffect, useRef, useState } from 'react';
import { replaceDutyRoster } from '../duty/actions';

type StaffUser = { id: string; name: string | null; email: string };
type DutyEntry = { userId: string; name: string };

type Props = {
  today: string;
  allStaff: StaffUser[];
  currentDuty: DutyEntry[];
  canEdit: boolean;
};

function PeopleIcon() {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="currentColor"
      aria-hidden="true"
      className="h-3.5 w-3.5 shrink-0 text-zinc-400 dark:text-zinc-500"
    >
      <path d="M7 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm7.5 1a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM1.6 15.5C2.3 12.9 4.4 11 7 11s4.7 1.9 5.4 4.5c.2.8-.4 1.5-1.2 1.5H2.8c-.8 0-1.4-.7-1.2-1.5Zm12 1.5h3.6c.8 0 1.4-.7 1.2-1.5-.5-2-2-3.5-3.9-3.5-.8 0-1.5.2-2.1.6.8 1 1.4 2.2 1.6 3.5 0 .3-.1.6-.4.9Z" />
    </svg>
  );
}

/** Compact "On duty" line for the Dashboard header; Edit opens a small popover. */
export default function OnDutyToday({ today, allStaff, currentDuty, canEdit }: Props) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(replaceDutyRoster, null);
  const wrapRef = useRef<HTMLDivElement>(null);

  // Close after a successful save.
  if (state?.success && open) {
    setOpen(false);
  }

  // Close on outside click or Escape.
  useEffect(() => {
    if (!open) return;
    function onDown(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false);
    }
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const currentUserIds = new Set(currentDuty.map((d) => d.userId));

  return (
    <div
      ref={wrapRef}
      className="relative mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs"
    >
      <PeopleIcon />
      <span className="text-zinc-500 dark:text-zinc-400">On duty:</span>
      {currentDuty.length === 0 ? (
        <span className="text-zinc-400 dark:text-zinc-500">No one yet</span>
      ) : (
        currentDuty.map((entry) => (
          <span
            key={entry.userId}
            className="inline-flex items-center gap-1 font-medium text-zinc-700 dark:text-zinc-200"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-green-500" aria-hidden="true" />
            {entry.name}
          </span>
        ))
      )}
      {canEdit && (
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="text-blue-600 hover:text-blue-700 dark:text-blue-400 dark:hover:text-blue-300"
        >
          Edit
        </button>
      )}
      <Link
        href="/admin/duty/history"
        className="text-zinc-400 hover:text-zinc-600 dark:text-zinc-500 dark:hover:text-zinc-300"
      >
        History
      </Link>

      {open && canEdit && (
        <form
          action={action}
          className="absolute top-full left-0 z-20 mt-2 w-60 rounded-lg border border-zinc-200 bg-white p-3 shadow-lg dark:border-zinc-700 dark:bg-zinc-900"
        >
          <input type="hidden" name="date" value={today} />
          <p className="mb-2 font-medium text-zinc-600 dark:text-zinc-400">Staff on duty today</p>
          <div className="mb-3 max-h-56 space-y-1 overflow-y-auto">
            {allStaff.map((u) => (
              <label
                key={u.id}
                className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <input
                  type="checkbox"
                  name="userIds"
                  value={u.id}
                  defaultChecked={currentUserIds.has(u.id)}
                  className="h-4 w-4 rounded border-zinc-300 accent-blue-600 dark:accent-blue-400"
                />
                <span className="text-sm text-zinc-700 dark:text-zinc-300">
                  {u.name ?? u.email}
                </span>
              </label>
            ))}
          </div>
          {state?.error && <p className="mb-2 text-red-500">{state.error}</p>}
          <button
            type="submit"
            disabled={pending}
            className="w-full rounded-md bg-blue-600 py-1.5 font-medium text-white hover:bg-blue-700 disabled:opacity-50 dark:bg-blue-700 dark:hover:bg-blue-600"
          >
            {pending ? 'Saving…' : 'Save'}
          </button>
        </form>
      )}
    </div>
  );
}
