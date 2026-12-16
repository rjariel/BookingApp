'use client';

import { useEffect, useId, useRef, useState } from 'react';

type Mode = { id: string; name: string };

export type PaymentEditChange = {
  before: { amount: number; modeId: string | null };
  after: { amount: number; modeId: string | null };
};

const peso = (n: number) => `₱${n.toLocaleString('en-PH', { minimumFractionDigits: 2 })}`;

/**
 * Opens when a save would change money already recorded on a booking (lower
 * the amount paid, or switch how it was paid). Shows Original vs Proposed and
 * asks why. Staff: the change goes to an admin for approval; admins: it saves
 * now and is logged with the reason. The server enforces both either way.
 */
export function PaymentEditDialog({
  change,
  modes,
  isAdmin,
  busy,
  onConfirm,
  onCancel,
}: {
  change: PaymentEditChange;
  modes: Mode[];
  isAdmin: boolean;
  busy: boolean;
  onConfirm: (reason: string) => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [reason, setReason] = useState('');
  const reasonId = useId();
  const titleId = useId();

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);

  const modeName = (id: string | null) =>
    id === null ? '—' : (modes.find((m) => m.id === id)?.name ?? 'Unknown method');
  const rows = [
    { field: 'Amount paid', from: peso(change.before.amount), to: peso(change.after.amount) },
    {
      field: 'Payment method',
      from: modeName(change.before.modeId),
      to: modeName(change.after.amount > 0 ? change.after.modeId : null),
    },
  ];
  const ok = reason.trim().length >= 3;

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onCancel();
      }}
      className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-lg border border-zinc-200 bg-white p-0 text-left shadow-xl backdrop:bg-zinc-900/40 dark:border-zinc-700 dark:bg-zinc-900"
    >
      <form
        method="dialog"
        onSubmit={(e) => {
          e.preventDefault();
          if (ok) onConfirm(reason.trim());
        }}
        className="space-y-4 p-5"
      >
        <div>
          <h2 id={titleId} className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
            {isAdmin ? 'Change a recorded payment' : 'Ask to change a recorded payment'}
          </h2>
          <p className="mt-1 text-sm text-zinc-500">
            {isAdmin
              ? 'This edits money already recorded. It saves now and is logged with your reason.'
              : 'This edits money already recorded, so an admin approves it first. Until then the booking keeps the recorded payment.'}
          </p>
        </div>

        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-zinc-500">
              <th className="pb-1 pr-3 font-medium">Field</th>
              <th className="pb-1 pr-3 font-medium">Original</th>
              <th className="pb-1 font-medium">Proposed</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const changed = r.from !== r.to;
              return (
                <tr key={r.field}>
                  <td className="py-1 pr-3 text-zinc-500">{r.field}</td>
                  <td
                    className={`py-1 pr-3 ${changed ? 'text-zinc-500 line-through decoration-zinc-400' : 'text-zinc-700 dark:text-zinc-300'}`}
                  >
                    {r.from}
                  </td>
                  <td
                    className={`py-1 ${changed ? 'font-semibold text-zinc-900 dark:text-zinc-100' : 'text-zinc-700 dark:text-zinc-300'}`}
                  >
                    {r.to}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>

        <label htmlFor={reasonId} className="block">
          <span className="mb-1 block text-xs font-medium text-zinc-600 dark:text-zinc-400">
            Reason (required)
          </span>
          <textarea
            id={reasonId}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={3}
            maxLength={500}
            required
            placeholder="e.g. client paid by GCash, not cash"
            className="w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 focus:border-zinc-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
          />
        </label>

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="rounded-md px-3 py-1.5 text-sm text-zinc-600 hover:bg-zinc-100 disabled:opacity-50 dark:text-zinc-400 dark:hover:bg-zinc-800"
          >
            Back
          </button>
          <button
            type="submit"
            disabled={!ok || busy}
            className="rounded-md bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
          >
            {busy ? 'Sending…' : isAdmin ? 'Save change' : 'Submit for approval'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
