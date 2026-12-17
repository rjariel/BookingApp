'use client';

import { type FormEvent, useId, useRef, useState, useTransition } from 'react';
import { PaymentModeChips } from '@/components/PaymentModeChips';
import { canLeave, DrawerHeader, SIDE_DRAWER } from '@/components/side-drawer';
import { type MethodPayment, methodChangeError } from '@/lib/payment-methods';

type Mode = { id: string; name: string };
type Result = { ok: boolean; error?: string; data?: { status?: 'saved' | 'requested' } };

const peso = (n: number) =>
  `${n < 0 ? '−' : ''}₱${Math.abs(n).toLocaleString('en-PH', { minimumFractionDigits: 2 })}`;

/**
 * Fix how recorded payments were made (e.g. saved as Cash, really GCash): tick
 * the wrong ones, pick the method, say why. Amounts and dates don't change.
 * Staff: an admin approves it first; admins: it saves now.
 */
export function ChangeMethodDrawer({
  payments,
  modes,
  isAdmin,
  action,
}: {
  payments: (MethodPayment & { mode: string | null })[];
  modes: Mode[];
  isAdmin: boolean;
  action: (formData: FormData) => Promise<Result>;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const uid = useId();
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [modeId, setModeId] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<'saved' | 'requested' | null>(null);
  const [busy, start] = useTransition();

  const open = () => {
    setChosen(new Set(payments.length === 1 && payments[0] ? [payments[0].id] : []));
    setModeId(null);
    setReason('');
    setError(null);
    setDone(null);
    ref.current?.showModal();
  };
  const dirty = modeId !== null || reason.trim() !== '' || (payments.length > 1 && chosen.size > 0);
  const mayClose = () => !busy && canLeave(dirty, ref.current);
  const close = () => {
    if (mayClose()) ref.current?.close();
  };

  const picked = payments.filter((p) => chosen.has(p.id));
  const total = picked.reduce((sum, p) => sum + p.amount, 0);
  const modeName = modes.find((m) => m.id === modeId)?.name;

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!modeId) return;
    const problem = methodChangeError(picked, modeId);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    const fd = new FormData();
    for (const p of picked) fd.append('paymentId', p.id);
    fd.set('paymentModeId', modeId);
    fd.set('changeReason', reason.trim());
    start(async () => {
      const r = await action(fd);
      if (!r.ok) {
        setError(r.error ?? 'Could not save. Try again.');
        return;
      }
      setDone(r.data?.status ?? 'saved');
      ref.current?.close();
    });
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        {done && (
          <span
            role="status"
            className={`text-xs ${done === 'saved' ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}`}
          >
            {done === 'saved' ? 'Payment method changed' : 'Sent for approval'}
          </span>
        )}
        <button
          type="button"
          onClick={open}
          className="rounded-md border border-zinc-200 px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
        >
          Change payment method
        </button>
      </div>

      {/* biome-ignore lint/a11y/useKeyWithClickEvents: backdrop click is a mouse shortcut; Esc and the Close button cover the keyboard */}
      <dialog
        ref={ref}
        aria-labelledby={`${uid}-title`}
        onClick={(e) => {
          if (e.target === e.currentTarget) close();
        }}
        onCancel={(e) => {
          if (!mayClose()) e.preventDefault();
        }}
        className={`${SIDE_DRAWER} bg-white text-zinc-900 backdrop:bg-black/50 sm:border-zinc-200 dark:bg-zinc-950 dark:text-zinc-100 dark:sm:border-zinc-800`}
      >
        <form onSubmit={submit} className="flex h-dvh flex-col">
          <DrawerHeader titleId={`${uid}-title`} title="Change payment method" onClose={close} />
          <div className="flex-1 space-y-5 overflow-y-auto overscroll-contain p-5">
            <p className="text-sm text-zinc-500">
              Amounts and dates stay the same; only how the money came in changes.{' '}
              {isAdmin
                ? 'It saves now and is logged with your reason.'
                : 'An admin approves it first.'}
            </p>

            <fieldset>
              <legend className="mb-2 text-xs font-medium text-zinc-600 dark:text-zinc-400">
                Which payments were recorded wrong?
              </legend>
              <ul className="divide-y divide-zinc-200 rounded-md border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
                {payments.map((p) => (
                  <li key={p.id}>
                    <label className="flex cursor-pointer items-center gap-3 px-3 py-2.5 text-sm hover:bg-zinc-50 dark:hover:bg-zinc-900">
                      <input
                        type="checkbox"
                        checked={chosen.has(p.id)}
                        onChange={(e) => {
                          const next = new Set(chosen);
                          if (e.target.checked) next.add(p.id);
                          else next.delete(p.id);
                          setChosen(next);
                          setError(null);
                        }}
                        className="size-4"
                      />
                      <span className="min-w-0 flex-1">
                        {p.bucket === 'package' ? 'Package / deposit' : 'Add-ons'}
                        {p.amount < 0 && <span className="text-zinc-500"> (correction)</span>}
                        <span className="block text-xs text-zinc-500">
                          {p.date} · {p.mode ?? 'No method'}
                        </span>
                      </span>
                      <span className="font-medium tabular-nums">{peso(p.amount)}</span>
                    </label>
                  </li>
                ))}
              </ul>
            </fieldset>

            <fieldset>
              <legend className="mb-2 text-xs font-medium text-zinc-600 dark:text-zinc-400">
                How was it really paid?
              </legend>
              <PaymentModeChips
                name={`${uid}-mode`}
                modes={modes}
                value={modeId}
                onChange={(m) => {
                  setModeId(m);
                  setError(null);
                }}
                required
                size="sm"
              />
            </fieldset>

            {picked.length > 0 && modeName && (
              <p className="rounded-md bg-zinc-100 px-3 py-2 text-sm dark:bg-zinc-900">
                {peso(total)} will count as <span className="font-semibold">{modeName}</span>.
              </p>
            )}

            <label htmlFor={`${uid}-reason`} className="block">
              <span className="mb-1 block text-xs font-medium text-zinc-600 dark:text-zinc-400">
                Reason (required)
              </span>
              <textarea
                id={`${uid}-reason`}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                rows={3}
                maxLength={500}
                required
                placeholder="e.g. Deposit was sent by GCash, not cash"
                className="w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm focus:border-zinc-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900"
              />
            </label>

            {error && (
              <p role="alert" className="text-sm text-red-600 dark:text-red-400">
                {error}
              </p>
            )}
          </div>
          <footer className="flex justify-end gap-2 border-t border-zinc-200 px-5 py-4 dark:border-zinc-800">
            <button
              type="button"
              onClick={close}
              disabled={busy}
              className="rounded-md px-3 py-2 text-sm text-zinc-600 hover:bg-zinc-100 disabled:opacity-50 dark:text-zinc-400 dark:hover:bg-zinc-900"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy || picked.length === 0 || !modeId || reason.trim().length < 3}
              className="rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:opacity-80 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
            >
              {busy ? 'Saving…' : isAdmin ? 'Save change' : 'Submit for approval'}
            </button>
          </footer>
        </form>
      </dialog>
    </>
  );
}
