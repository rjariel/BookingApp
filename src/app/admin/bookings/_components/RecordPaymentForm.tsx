'use client';

import { useActionState, useState, useTransition } from 'react';
import DateField from '@/components/DateField';
import { PaymentModeChips } from '@/components/PaymentModeChips';
import { defaultPaidOn } from '@/lib/booking-timing';
import { isPaymentEdit } from '@/lib/cash-edits';
import { isMethodOnlyEdit, PICK_PAYMENTS_ERROR } from '@/lib/payment-methods';
import { phDateStr } from '@/lib/timezone';
import { type PaymentEditChange, PaymentEditDialog } from './PaymentEditDialog';
import { SplitPaymentFields } from './SplitPaymentFields';

type PaymentMode = { id: string; name: string };

type Props = {
  bookingId: string;
  amountTotal: string;
  amountPaid: string;
  /** Method preselected in the form (the recorded one, else the client's choice). */
  paymentModeId: string | null;
  /** Method saved on this bucket now (null when nothing is recorded). */
  recordedModeId: string | null;
  /** Paid in more than one payment, so changing the method needs picking which. */
  severalPayments: boolean;
  paymentModes: PaymentMode[];
  /** Admins save a payment correction now (with a reason); staff send it for approval. */
  isAdmin: boolean;
  action: (formData: FormData) => Promise<Result | undefined>;
  title?: string;
  triggerLabel?: string;
  amountFieldName?: string;
  modeFieldName?: string;
  amountHelpText?: string;
  /** The session's date ("YYYY-MM-DD", PH), used to default "Date paid". */
  sessionDate: string;
};

const inputCls =
  'w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 placeholder-zinc-400 focus:border-zinc-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100';

type Result = { ok: boolean; error?: string; data?: { status?: 'saved' | 'requested' } };
type State = Result | null;

export default function RecordPaymentForm({
  amountTotal,
  amountPaid,
  paymentModeId,
  recordedModeId,
  severalPayments,
  paymentModes,
  isAdmin,
  action,
  title = 'Record payment',
  triggerLabel = 'Record payment',
  amountFieldName = 'amountPaid',
  modeFieldName = 'paymentModeId',
  amountHelpText = 'New cumulative total paid (₱) — enter full amount collected so far',
  sessionDate,
}: Props) {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState(amountPaid);
  const [modeId, setModeId] = useState<string | null>(paymentModeId);
  // Bumped each time the form opens, so a reopened form starts without splits.
  const [openCount, setOpenCount] = useState(0);
  const todayPh = phDateStr();
  const [paidOn, setPaidOn] = useState(() => defaultPaidOn(sessionDate, todayPh));

  const [state, formAction, saving] = useActionState(async (_prev: State, fd: FormData) => {
    const result = await action(fd);
    setReview(null);
    if (result?.ok) setOpen(false);
    return result ?? null;
  }, null);
  const [confirming, startConfirm] = useTransition();
  const pending = saving || confirming;
  // Set when Save would change money already recorded: the reason dialog is open.
  const [review, setReview] = useState<{ fd: FormData; change: PaymentEditChange } | null>(null);

  // Method changed, but it was paid in several payments: they pick which ones instead.
  const [pickPayments, setPickPayments] = useState(false);

  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    setPickPayments(false);
    const next = parseFloat(amount) || 0;
    const change: PaymentEditChange = {
      before: { amount: parseFloat(amountPaid) || 0, modeId: recordedModeId },
      after: { amount: next, modeId: next > 0 ? modeId : null },
    };
    if (!isPaymentEdit(change.before, change.after)) return; // a new payment: save as usual
    e.preventDefault();
    if (severalPayments && isMethodOnlyEdit(change.before, change.after)) {
      setPickPayments(true);
      return;
    }
    setReview({ fd: new FormData(e.currentTarget), change });
  };

  const requested = state?.ok && state.data?.status === 'requested';

  if (!open) {
    return (
      <>
        {requested && (
          <p
            role="status"
            className="mb-2 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950/30 dark:text-amber-300"
          >
            Sent for approval. The recorded payment stays until an admin approves the change.
          </p>
        )}
        <button
          type="button"
          onClick={() => {
            setAmount(amountPaid);
            setModeId(paymentModeId);
            setPaidOn(defaultPaidOn(sessionDate, phDateStr()));
            setOpenCount((n) => n + 1);
            setOpen(true);
          }}
          className="rounded-md bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white transition-opacity hover:opacity-90 dark:bg-emerald-500"
        >
          {triggerLabel}
        </button>
      </>
    );
  }

  return (
    <div className="rounded-md border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-700 dark:bg-zinc-900/50">
      <h3 className="mb-3 text-sm font-semibold text-zinc-900 dark:text-zinc-100">{title}</h3>

      {state && !state.ok && (
        <p className="mb-3 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/30 dark:text-red-400">
          {state.error}
        </p>
      )}

      {/* Payment summary */}
      {(() => {
        const total = parseFloat(amountTotal);
        const paid = parseFloat(amountPaid);
        const balance = total - paid;
        const fmt = (n: number) => `₱${n.toLocaleString('en-PH', { minimumFractionDigits: 2 })}`;
        return (
          <div className="mb-3 grid grid-cols-3 gap-2 rounded-md bg-zinc-100 px-3 py-2 text-xs dark:bg-zinc-800">
            <div>
              <p className="text-zinc-500">Total</p>
              <p className="font-semibold text-zinc-800 dark:text-zinc-200">{fmt(total)}</p>
            </div>
            <div>
              <p className="text-zinc-500">Collected</p>
              <p className="font-semibold text-zinc-800 dark:text-zinc-200">{fmt(paid)}</p>
            </div>
            <div>
              <p className="text-zinc-500">Balance</p>
              <p
                className={`font-semibold ${
                  balance > 0
                    ? 'text-orange-600 dark:text-orange-400'
                    : balance <= -0.01
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-emerald-600 dark:text-emerald-400'
                }`}
              >
                {balance > 0
                  ? fmt(balance)
                  : balance <= -0.01
                    ? `Overpaid ${fmt(-balance)}`
                    : 'Paid'}
              </p>
            </div>
          </div>
        );
      })()}

      {review && (
        <PaymentEditDialog
          change={review.change}
          modes={paymentModes}
          isAdmin={isAdmin}
          busy={pending}
          onCancel={() => setReview(null)}
          onConfirm={(reason) => {
            const fd = review.fd;
            fd.set('changeReason', reason);
            startConfirm(() => formAction(fd));
          }}
        />
      )}

      <form action={formAction} onSubmit={onSubmit} className="space-y-3">
        <label className="block">
          <span className="block text-xs font-medium text-zinc-500 mb-1">{amountHelpText}</span>
          <input
            name={amountFieldName}
            type="number"
            step="0.01"
            min="0"
            required
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            className={inputCls}
          />
        </label>

        <fieldset>
          <legend className="block text-xs font-medium text-zinc-500 mb-1">Payment method</legend>
          <PaymentModeChips
            name={modeFieldName}
            modes={paymentModes}
            value={modeId}
            onChange={setModeId}
            required={(parseFloat(amount) || 0) > 0}
            size="sm"
          />
        </fieldset>

        <SplitPaymentFields
          key={openCount}
          collecting={Math.round(((parseFloat(amount) || 0) - parseFloat(amountPaid)) * 100) / 100}
          mainModeId={modeId}
          modes={paymentModes}
        />

        <label className="block">
          <span className="block text-xs font-medium text-zinc-500 mb-1">
            Date paid — when the money was collected
          </span>
          <DateField
            name="paidOn"
            max={todayPh}
            required
            value={paidOn}
            onChange={(v) => setPaidOn(v)}
            className={inputCls}
          />
          {paidOn !== todayPh && (
            <span className="mt-1 block text-xs text-amber-700 dark:text-amber-400">
              Entered late — counts on {paidOn} in the audit.
            </span>
          )}
        </label>

        {pickPayments && (
          <p role="alert" className="text-sm text-amber-800 dark:text-amber-300">
            {PICK_PAYMENTS_ERROR}{' '}
            <a href="#payment-history" className="underline underline-offset-2">
              Go to Payment history
            </a>
          </p>
        )}

        <div className="flex items-center gap-2 pt-1">
          <button
            type="submit"
            disabled={pending}
            className="rounded-md bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white hover:opacity-80 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
          >
            {pending ? 'Saving…' : 'Save'}
          </button>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="rounded-md px-3 py-1.5 text-sm text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}
