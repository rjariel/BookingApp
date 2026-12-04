'use client';

import { overpaidAmount } from '@/lib/pricing';

const fmt = (n: number) => `₱${n.toLocaleString('en-PH', { minimumFractionDigits: 2 })}`;

/**
 * Shown inside a payment form when the amount entered is more than the total.
 * Staff must tick the confirmation and say why before the form submits; the
 * server checks the same fields (see `checkOverpayment` in ../actions.ts) and
 * saves the reason to the booking's notes. Renders nothing when not overpaid.
 */
export default function OverpaymentConfirm({ total, paid }: { total: number; paid: number }) {
  const over = overpaidAmount(total, paid);
  if (over === 0) return null;

  return (
    <div
      role="alert"
      className="space-y-2 rounded-md border border-amber-300 bg-amber-50 px-4 py-3 dark:border-amber-800 dark:bg-amber-950/20"
    >
      <div>
        <p className="text-sm font-semibold text-amber-800 dark:text-amber-300">
          {fmt(over)} more than the total ({fmt(total)})
        </p>
        <p className="mt-0.5 text-xs text-amber-700 dark:text-amber-400/90">
          Check the amount for a typo. If the customer really paid extra, confirm it below. The note
          is saved on the booking so the extra cash can be explained at the end-of-day count.
        </p>
      </div>
      <label className="flex items-center gap-2 text-sm text-amber-900 dark:text-amber-200">
        <input
          type="checkbox"
          name="overpaymentConfirmed"
          value="1"
          required
          className="h-4 w-4 rounded border-amber-400"
        />
        The customer paid {fmt(over)} extra
      </label>
      <input
        type="text"
        name="overpaymentNote"
        required
        maxLength={200}
        placeholder="Why? e.g. Customer said keep the change"
        aria-label="Reason for the overpayment"
        className="w-full rounded-md border border-amber-300 bg-white px-3 py-2 text-sm text-zinc-900 placeholder-zinc-400 focus:border-amber-500 focus:outline-none dark:border-amber-800 dark:bg-zinc-900 dark:text-zinc-100"
      />
    </div>
  );
}
