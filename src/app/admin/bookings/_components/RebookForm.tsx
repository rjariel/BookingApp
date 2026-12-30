'use client';

import { useActionState } from 'react';
import DateField from '@/components/DateField';
import { PaymentModeChips } from '@/components/PaymentModeChips';
import { durationLabel } from '@/lib/booking-rules';
import type { ActionResult } from '../actions';

type PaymentMode = { id: string; name: string };

type Props = {
  originalId: string;
  clientName: string;
  packageName: string;
  packagePrice: string;
  durationMin: number;
  /** Package money already paid on this booking, carried to the new one. */
  packageCredit: number;
  /** The rescheduling fee add-on and what it costs for this package. */
  feeName: string;
  fee: number;
  /** Today in PH, "YYYY-MM-DD", the default date the fee was paid. */
  today: string;
  paymentModes: PaymentMode[];
  action: (formData: FormData) => Promise<ActionResult<{ id: string }>>;
};

const initialState: ActionResult<{ id: string }> | null = null;

const labelCls = 'block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1';
const inputCls =
  'w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 placeholder-zinc-400 focus:border-zinc-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100';

function fmtMoney(n: number) {
  return `₱${n.toLocaleString('en-PH', { minimumFractionDigits: 2 })}`;
}

function localDateTimeToUTCISO(localDT: string): string {
  return new Date(localDT).toISOString();
}

export default function RebookForm({
  clientName,
  packageName,
  packagePrice,
  durationMin,
  packageCredit,
  feeName,
  fee,
  today,
  paymentModes,
  action,
}: Props) {
  const now = new Date();
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const defaultDate = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
  const defaultTime = `${pad2(now.getHours())}:${pad2(now.getMinutes())}`;

  const [state, formAction, pending] = useActionState(
    async (_prev: typeof initialState, formData: FormData) => {
      const date = formData.get('startDate') as string;
      const time = formData.get('startTime') as string;
      formData.set('startsAt', localDateTimeToUTCISO(`${date}T${time}`));
      return action(formData);
    },
    initialState,
  );

  return (
    <form action={formAction} className="space-y-6">
      {state && !state.ok && (
        <div
          className={`rounded-md px-4 py-3 text-sm ${
            state.conflict
              ? 'border-2 border-yellow-300 bg-yellow-50 text-zinc-900 dark:border-yellow-300/70 dark:bg-yellow-300/10 dark:text-zinc-100'
              : 'bg-red-50 text-red-700 dark:bg-red-950/30 dark:text-red-400'
          }`}
        >
          {state.error}
        </div>
      )}

      {/* Original booking summary (read-only) */}
      <div className="rounded-md border border-zinc-200 bg-zinc-50 px-4 py-3 dark:border-zinc-700 dark:bg-zinc-900/50">
        <p className="text-xs uppercase tracking-wide text-zinc-500">Rebooking</p>
        <p className="mt-1 text-sm font-medium text-zinc-900 dark:text-zinc-100">{clientName}</p>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          {packageName} — {fmtMoney(parseFloat(packagePrice))} ({durationLabel(durationMin)})
        </p>
      </div>

      {/* New date & time */}
      <section className="space-y-4">
        <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">New date & time</h2>
        <div className="grid grid-cols-2 gap-4">
          <label className="block">
            <span className={labelCls}>Date *</span>
            <DateField name="startDate" defaultValue={defaultDate} className={inputCls} required />
          </label>
          <label className="block">
            <span className={labelCls}>Time *</span>
            <input
              type="time"
              name="startTime"
              defaultValue={defaultTime}
              className={inputCls}
              required
            />
          </label>
        </div>
      </section>

      {/* Package carried over */}
      <section className="space-y-2">
        <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Package</h2>
        <div className="rounded-md border border-zinc-200 px-4 py-3 text-sm dark:border-zinc-700">
          {packageCredit > 0 ? (
            <p className="text-zinc-700 dark:text-zinc-300">
              <span className="font-semibold">{fmtMoney(packageCredit)}</span> already paid on this
              booking carries over to the new date.{' '}
              {packageCredit + 0.005 < parseFloat(packagePrice) ? (
                <span className="text-orange-600 dark:text-orange-400">
                  {fmtMoney(parseFloat(packagePrice) - packageCredit)} of the package is still due.
                </span>
              ) : (
                <span className="text-emerald-600 dark:text-emerald-400">Package fully paid.</span>
              )}
            </p>
          ) : (
            <p className="text-orange-600 dark:text-orange-400">
              Nothing was paid on this package yet, so the full {fmtMoney(parseFloat(packagePrice))}{' '}
              is still due on the new booking.
            </p>
          )}
        </div>
      </section>

      {/* Rescheduling fee, added as an add-on */}
      <section className="space-y-4">
        <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">{feeName}</h2>
        <div className="rounded-md border border-blue-200 bg-blue-50 px-4 py-3 dark:border-blue-900 dark:bg-blue-950/20">
          <p className="text-sm text-blue-700 dark:text-blue-400">
            <span className="font-semibold">{fmtMoney(fee)}</span>, paid now. It goes on the new
            booking&rsquo;s Add-ons as its own line with the method you pick here.
          </p>
        </div>
        <fieldset>
          <legend className={labelCls}>How was the fee paid? *</legend>
          <PaymentModeChips name="feeModeId" modes={paymentModes} required />
        </fieldset>
        <label className="block max-w-xs">
          <span className={labelCls}>Date paid</span>
          <DateField name="paidOn" defaultValue={today} max={today} className={inputCls} />
        </label>
      </section>

      {/* Notes */}
      <section className="space-y-2">
        <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Notes</h2>
        <textarea
          name="notes"
          rows={3}
          placeholder="Reason for rebooking, or other internal notes…"
          className={`${inputCls} resize-y`}
        />
      </section>

      <div className="border-t border-zinc-100 pt-6 dark:border-zinc-800">
        <button
          type="submit"
          disabled={pending}
          className="rounded-md bg-zinc-900 px-5 py-2 text-sm font-medium text-white transition-opacity hover:opacity-80 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
        >
          {pending ? 'Rebooking…' : 'Confirm rebooking'}
        </button>
      </div>
    </form>
  );
}
