'use client';

import { useActionState } from 'react';
import DateField from '@/components/DateField';
import { PaymentModeChips } from '@/components/PaymentModeChips';
import { phDateStr } from '@/lib/timezone';

type PaymentMode = { id: string; name: string };
type State = { ok: boolean; error?: string } | null;

type Props = {
  claimedAmount: string;
  /** Default "date paid": the PH day the client sent the receipt. */
  sentOn: string;
  paymentModes: PaymentMode[];
  action: (formData: FormData) => Promise<{ ok: boolean; error?: string }>;
};

const fieldCls =
  'w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 focus:border-zinc-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100';

export default function VerifyReceiptForm({ claimedAmount, sentOn, paymentModes, action }: Props) {
  const [state, formAction, pending] = useActionState(
    async (_prev: State, fd: FormData) => action(fd),
    null,
  );
  const gcash = paymentModes.find((m) => m.name.trim().toLowerCase() === 'gcash');

  return (
    <form action={formAction} className="flex flex-col gap-3">
      {state && !state.ok && (
        <p
          role="alert"
          className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/30 dark:text-red-400"
        >
          {state.error}
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="text-xs text-zinc-500">
          Amount received (₱)
          <input
            name="amount"
            type="number"
            min="0.01"
            step="0.01"
            required
            defaultValue={parseFloat(claimedAmount)}
            className={`${fieldCls} mt-1`}
          />
        </label>
        <fieldset className="col-span-full text-xs text-zinc-500">
          <legend className="mb-1">Method</legend>
          <PaymentModeChips
            name="paymentModeId"
            modes={paymentModes}
            defaultValue={gcash?.id}
            required
            size="sm"
          />
        </fieldset>
        <label className="text-xs text-zinc-500">
          Date paid
          <DateField
            name="paidOn"
            max={phDateStr()}
            defaultValue={sentOn}
            className={`${fieldCls} mt-1`}
          />
        </label>
      </div>
      <p className="text-xs text-zinc-500">
        Check the amount against your GCash app, not just the screenshot. Verifying records the
        payment and confirms the booking.
      </p>
      <div>
        <button
          type="submit"
          disabled={pending}
          className="rounded-md bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50 dark:bg-emerald-500"
        >
          {pending ? 'Verifying…' : 'Verify & confirm booking'}
        </button>
      </div>
    </form>
  );
}
