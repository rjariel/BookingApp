'use client';

import { type FormEvent, useId, useRef, useState, useTransition } from 'react';
import { CASH_EDIT_KIND_LABELS, type CashEditKind, type CashEditValues } from '@/lib/cash-edits';
import { submitCashEdit } from '../edit-actions';

const INPUT =
  'w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 placeholder-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:ring-zinc-400';
const LABEL = 'block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1';

const fmt = (v: string | null | undefined) =>
  `₱${parseFloat(v ?? '0').toLocaleString('en-PH', { minimumFractionDigits: 2 })}`;

/**
 * Change a saved Cash Flow entry. `mode="request"` (staff): sends the change to
 * an admin, and the saved value stays until it's approved. `mode="direct"`
 * (admin): applies it now. A reason is required either way and is logged.
 */
export default function EditEntryDialog({
  kind,
  id,
  values,
  pending,
  mode,
  maxDate,
  triggerLabel,
}: {
  kind: CashEditKind;
  id: string;
  /** The entry as saved. */
  values: CashEditValues;
  /** The change already waiting for approval, if any (staff only). */
  pending?: CashEditValues | null;
  mode: 'request' | 'direct';
  /** Latest date allowed (today, PH time). */
  maxDate: string;
  triggerLabel?: string;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [busy, startTransition] = useTransition();
  const uid = useId();

  // Start from the waiting change, so staff can tweak it rather than retype it.
  const start = pending ?? values;
  const isRequest = mode === 'request';

  const open = () => {
    setError(null);
    formRef.current?.reset();
    dialogRef.current?.showModal();
  };

  // onSubmit, not `action`: React resets an action form after every submit,
  // which would wipe what staff typed whenever the server refuses it.
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    setError(null);
    startTransition(async () => {
      const res = await submitCashEdit(formData);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      dialogRef.current?.close();
      setSent(true);
    });
  };

  return (
    <>
      <button
        type="button"
        onClick={open}
        className="text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
      >
        {triggerLabel ?? (isRequest ? 'Request change' : 'Edit')}
      </button>
      {sent && isRequest && !pending && (
        <span className="ml-2 text-xs text-emerald-600 dark:text-emerald-400">Sent to admin</span>
      )}

      <dialog
        ref={dialogRef}
        aria-labelledby={`${uid}-title`}
        className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-lg border border-zinc-200 bg-white p-0 text-left text-zinc-900 shadow-xl backdrop:bg-black/50 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100"
      >
        <form ref={formRef} onSubmit={submit} className="space-y-4 p-5">
          <input type="hidden" name="kind" value={kind} />
          <input type="hidden" name="id" value={id} />

          <div>
            <h2 id={`${uid}-title`} className="text-sm font-semibold">
              {isRequest ? 'Request a change' : 'Edit'} — {CASH_EDIT_KIND_LABELS[kind]}
              {values.date ? `, ${values.date}` : ''}
            </h2>
            <p className="mt-1 text-xs text-zinc-500">
              {isRequest
                ? `Saved: ${fmt(values.amount)}. An admin has to approve your change before it replaces the saved value.`
                : `Saved: ${fmt(values.amount)}. Your edit applies right away and is logged with your reason.`}
            </p>
            {pending && (
              <p className="mt-2 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
                You already asked to change it to {fmt(pending.amount)}. Sending again replaces that
                request.
              </p>
            )}
          </div>

          {kind !== 'cash_report' && (
            <div>
              <label htmlFor={`${uid}-date`} className={LABEL}>
                Date
              </label>
              <input
                id={`${uid}-date`}
                name="date"
                type="date"
                max={maxDate}
                defaultValue={start.date ?? ''}
                required
                className={INPUT}
              />
            </div>
          )}

          <div>
            <label htmlFor={`${uid}-amount`} className={LABEL}>
              {kind === 'cash_report' ? 'Cash on hand (₱)' : 'Amount (₱)'}
            </label>
            <input
              id={`${uid}-amount`}
              name="amount"
              type="number"
              step="0.01"
              min={kind === 'cash_report' ? '0' : '0.01'}
              defaultValue={start.amount ?? ''}
              required
              className={INPUT}
            />
          </div>

          {kind === 'cash_income' && (
            <div>
              <label htmlFor={`${uid}-source`} className={LABEL}>
                Source
              </label>
              <input
                id={`${uid}-source`}
                name="source"
                type="text"
                maxLength={500}
                defaultValue={start.source ?? ''}
                required
                className={INPUT}
              />
            </div>
          )}

          {kind === 'cash_withdrawal' && (
            <div>
              <label htmlFor={`${uid}-reason`} className={LABEL}>
                Withdrawal reason
              </label>
              <input
                id={`${uid}-reason`}
                name="reason"
                type="text"
                maxLength={500}
                defaultValue={start.reason ?? ''}
                required
                className={INPUT}
              />
            </div>
          )}

          <div>
            <label htmlFor={`${uid}-notes`} className={LABEL}>
              Notes <span className="text-zinc-400">(optional)</span>
            </label>
            <textarea
              id={`${uid}-notes`}
              name="notes"
              rows={2}
              maxLength={1000}
              defaultValue={start.notes ?? ''}
              className={INPUT}
            />
          </div>

          <div>
            <label htmlFor={`${uid}-why`} className={LABEL}>
              Why are you changing it?
            </label>
            <input
              id={`${uid}-why`}
              name="changeReason"
              type="text"
              minLength={3}
              maxLength={500}
              required
              placeholder="e.g. miscounted, recounted at 9pm"
              className={INPUT}
            />
          </div>

          {error && (
            <p role="alert" className="text-xs text-red-500">
              {error}
            </p>
          )}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => dialogRef.current?.close()}
              className="rounded-md px-3 py-2 text-sm text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-900"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white transition-opacity hover:opacity-80 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
            >
              {busy ? 'Sending…' : isRequest ? 'Send for approval' : 'Save edit'}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
