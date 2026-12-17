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

type AddonOption = { id: string; name: string; price: string };
type CurrentAddon = { addonId: string; name: string; qty: number; unitPrice: string };
type PaymentMode = { id: string; name: string };
type Result = { ok: boolean; error?: string; data?: { status?: 'saved' | 'requested' } };
type State = Result | null;

type Props = {
  /** Lines on the booking, at the price they were sold for. */
  currentAddons: CurrentAddon[];
  /** Every active add-on the studio offers. */
  allAddons: AddonOption[];
  /** Cumulative add-ons amount paid so far. */
  addonsPaid: number;
  paymentMode: PaymentMode | null;
  /** How the add-ons were paid, from the ledger, e.g. "Cash ₱100 · GCash ₱150" when split. */
  paidByLabel?: string | null;
  /** Paid in more than one payment, so changing the method needs picking which. */
  severalPayments: boolean;
  paymentModes: PaymentMode[];
  /** The session's date ("YYYY-MM-DD", PH), used to default "Date paid". */
  sessionDate: string;
  /** Changing the add-on lines follows `canEditBookingAddons`; payments are always allowed. */
  canEditItems: boolean;
  /** Admins save a payment correction now (with a reason); staff send it for approval. */
  isAdmin: boolean;
  action: (formData: FormData) => Promise<Result | undefined>;
};

const fmt = (n: number) => `₱${n.toLocaleString('en-PH', { minimumFractionDigits: 2 })}`;

const inputCls =
  'w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 placeholder-zinc-400 focus:border-zinc-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100';

/**
 * Add-ons and their payment in one place: pick any add-ons the studio offers,
 * see the add-ons total, then record what was collected, how, when, and an
 * optional note. Saved together by `saveBookingAddons`.
 */
export default function AddonsPanel({
  currentAddons,
  allAddons,
  addonsPaid,
  paymentMode,
  paidByLabel,
  severalPayments,
  paymentModes,
  sessionDate,
  canEditItems,
  isAdmin,
  action,
}: Props) {
  const [open, setOpen] = useState(false);
  const [lines, setLines] = useState<CurrentAddon[]>(currentAddons);
  const [amount, setAmount] = useState(String(addonsPaid));
  const [modeId, setModeId] = useState<string | null>(paymentMode?.id ?? null);
  // Bumped each time the form opens, so a reopened form starts without splits.
  const [openCount, setOpenCount] = useState(0);
  const todayPh = phDateStr();
  const [paidOn, setPaidOn] = useState(() => defaultPaidOn(sessionDate, todayPh));

  const [state, formAction, saving] = useActionState(async (_prev: State, fd: FormData) => {
    fd.set('addonsJson', JSON.stringify(lines.map((l) => ({ addonId: l.addonId, qty: l.qty }))));
    const result = await action(fd);
    setReview(null);
    if (result?.ok) setOpen(false);
    return result ?? null;
  }, null);
  const [confirming, startConfirm] = useTransition();
  const pending = saving || confirming;
  // Set when Save would change money already recorded: the reason dialog is open.
  const [review, setReview] = useState<{ fd: FormData; change: PaymentEditChange } | null>(null);
  const requested = state?.ok && state.data?.status === 'requested';

  // Method changed, but it was paid in several payments: they pick which ones instead.
  const [pickPayments, setPickPayments] = useState(false);

  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    setPickPayments(false);
    const next = parseFloat(amount) || 0;
    const change: PaymentEditChange = {
      before: { amount: addonsPaid, modeId: paymentMode?.id ?? null },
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

  const totalOf = (list: CurrentAddon[]) =>
    list.reduce((sum, l) => sum + parseFloat(l.unitPrice) * l.qty, 0);
  const savedTotal = totalOf(currentAddons);

  if (!open) {
    const balance = savedTotal - addonsPaid;
    return (
      <>
        {currentAddons.length > 0 ? (
          <ul className="mb-3 divide-y divide-blue-100 rounded-md border border-blue-200/60 bg-white text-sm dark:divide-blue-900/40 dark:border-blue-900/40 dark:bg-zinc-950">
            {currentAddons.map((l) => (
              <li key={l.addonId} className="flex items-center justify-between gap-3 px-4 py-2">
                <span className="text-zinc-800 dark:text-zinc-200">
                  {l.name}
                  <span className="ml-1.5 text-xs text-zinc-500">
                    {l.qty} × {fmt(parseFloat(l.unitPrice))}
                  </span>
                </span>
                <span className="text-zinc-800 dark:text-zinc-200">
                  {fmt(parseFloat(l.unitPrice) * l.qty)}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mb-3 text-sm text-zinc-500">No add-ons yet.</p>
        )}
        {requested && (
          <p
            role="status"
            className="mb-3 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950/30 dark:text-amber-300"
          >
            Sent for approval. The recorded add-ons payment stays until an admin approves the
            change.
          </p>
        )}
        <div className="mb-3 divide-y divide-blue-100 rounded-md border border-blue-200/60 bg-white text-sm dark:divide-blue-900/40 dark:border-blue-900/40 dark:bg-zinc-950">
          <Row label="Add-ons total" value={fmt(savedTotal)} />
          <Row
            label="Add-ons balance"
            value={balanceLabel(balance, addonsPaid)}
            tone={balanceTone(balance)}
          />
          <Row label="Payment method" value={paidByLabel || paymentMode?.name || '—'} />
        </div>
        <button
          type="button"
          onClick={() => {
            setLines(currentAddons);
            setAmount(String(addonsPaid));
            setModeId(paymentMode?.id ?? null);
            setPaidOn(defaultPaidOn(sessionDate, phDateStr()));
            setOpenCount((n) => n + 1);
            setOpen(true);
          }}
          className="rounded-md bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white transition-opacity hover:opacity-90 dark:bg-emerald-500"
        >
          {currentAddons.length > 0 ? 'Update add-ons & payment' : '+ Add add-ons'}
        </button>
      </>
    );
  }

  const total = totalOf(lines);
  const amountNum = parseFloat(amount) || 0;
  const balance = total - amountNum;
  const delta = Math.round((amountNum - addonsPaid) * 100) / 100;
  const available = allAddons.filter((a) => !lines.some((l) => l.addonId === a.id));

  const setQty = (addonId: string, qty: number) =>
    setLines((prev) => prev.map((l) => (l.addonId === addonId ? { ...l, qty } : l)));

  return (
    <>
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
      <form
        action={formAction}
        onSubmit={onSubmit}
        className="space-y-4 rounded-md border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-700 dark:bg-zinc-900/50"
      >
        {state && !state.ok && (
          <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/30 dark:text-red-400">
            {state.error}
          </p>
        )}

        {/* 1. Add-ons */}
        <fieldset className="space-y-2">
          <legend className="mb-1 text-xs font-medium text-zinc-500">Add-ons</legend>
          {lines.length === 0 && <p className="text-sm text-zinc-400">None selected.</p>}
          {lines.length > 0 && (
            <ul className="divide-y divide-zinc-200 rounded-md border border-zinc-200 bg-white text-sm dark:divide-zinc-800 dark:border-zinc-700 dark:bg-zinc-950">
              {lines.map((l) => (
                <li key={l.addonId} className="flex items-center gap-3 px-3 py-2">
                  <span className="min-w-0 flex-1 text-zinc-800 dark:text-zinc-200">
                    {l.name}
                    <span className="ml-1.5 text-xs text-zinc-500">
                      {fmt(parseFloat(l.unitPrice))} each
                    </span>
                  </span>
                  {canEditItems ? (
                    <>
                      <input
                        type="number"
                        min="1"
                        value={l.qty}
                        onChange={(e) =>
                          setQty(l.addonId, Math.max(1, parseInt(e.currentTarget.value, 10) || 1))
                        }
                        aria-label={`Quantity of ${l.name}`}
                        className="w-14 rounded border border-zinc-300 bg-white px-2 py-1 text-center text-sm dark:border-zinc-600 dark:bg-zinc-900"
                      />
                      <span className="w-24 text-right font-medium text-zinc-800 dark:text-zinc-200">
                        {fmt(parseFloat(l.unitPrice) * l.qty)}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setLines((prev) => prev.filter((x) => x.addonId !== l.addonId))
                        }
                        aria-label={`Remove ${l.name}`}
                        className="rounded px-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-red-600 dark:hover:bg-zinc-800"
                      >
                        ✕
                      </button>
                    </>
                  ) : (
                    <span className="text-zinc-600 dark:text-zinc-400">
                      {l.qty} · {fmt(parseFloat(l.unitPrice) * l.qty)}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
          {canEditItems ? (
            available.length > 0 && (
              <select
                value=""
                onChange={(e) => {
                  const addon = allAddons.find((a) => a.id === e.target.value);
                  if (addon) {
                    setLines((prev) => [
                      ...prev,
                      { addonId: addon.id, name: addon.name, qty: 1, unitPrice: addon.price },
                    ]);
                  }
                }}
                aria-label="Add an add-on"
                className={inputCls}
              >
                <option value="">+ Add an add-on…</option>
                {available.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} — {fmt(parseFloat(a.price))}
                  </option>
                ))}
              </select>
            )
          ) : (
            <p className="text-xs text-zinc-500">
              Add-ons can't be changed on a cancelled, no-show or rebooked booking. You can still
              record a payment.
            </p>
          )}
        </fieldset>

        {/* 2. Totals */}
        <div className="grid grid-cols-3 gap-2 rounded-md bg-zinc-100 px-3 py-2 text-xs dark:bg-zinc-800">
          <div>
            <p className="text-zinc-500">Add-ons total</p>
            <p className="font-semibold text-zinc-800 dark:text-zinc-200">{fmt(total)}</p>
          </div>
          <div>
            <p className="text-zinc-500">Paid before</p>
            <p className="font-semibold text-zinc-800 dark:text-zinc-200">{fmt(addonsPaid)}</p>
          </div>
          <div>
            <p className="text-zinc-500">Balance after saving</p>
            <p className={`font-semibold ${balanceTone(balance)}`}>
              {balanceLabel(balance, amountNum, true)}
            </p>
          </div>
        </div>

        {/* 3. Payment */}
        <label className="block">
          <span className="mb-1 flex items-baseline justify-between gap-3 text-xs font-medium text-zinc-500">
            <span>Add-ons paid so far (₱), including earlier payments</span>
            {Math.abs(total - amountNum) >= 0.01 && total > 0 && (
              <button
                type="button"
                onClick={() => setAmount(String(Math.round(total * 100) / 100))}
                className="shrink-0 font-semibold text-emerald-700 hover:underline dark:text-emerald-400"
              >
                Paid in full ({fmt(total)})
              </button>
            )}
          </span>
          <input
            name="addonsAmountPaid"
            type="number"
            step="0.01"
            min="0"
            required
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            className={inputCls}
          />
          {delta !== 0 && (
            <span
              className={`mt-1 block text-xs ${
                delta > 0
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-amber-700 dark:text-amber-400'
              }`}
            >
              {delta > 0 ? `Collecting ${fmt(delta)} now` : `Correction: ${fmt(delta)}`}
            </span>
          )}
        </label>

        <fieldset>
          <legend className="mb-1 block text-xs font-medium text-zinc-500">Payment method</legend>
          <PaymentModeChips
            name="addonsPaymentModeId"
            modes={paymentModes}
            value={modeId}
            onChange={setModeId}
            required={amountNum > 0}
            size="sm"
          />
        </fieldset>

        <SplitPaymentFields
          key={openCount}
          collecting={delta}
          mainModeId={modeId}
          modes={paymentModes}
        />

        <label className="block">
          <span className="mb-1 block text-xs font-medium text-zinc-500">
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

        <label className="block">
          <span className="mb-1 block text-xs font-medium text-zinc-500">
            Notes (optional) — saved to the booking’s notes
          </span>
          <textarea
            name="addonsNote"
            rows={2}
            maxLength={500}
            placeholder="e.g. Paid cash at the studio on the session day"
            className={inputCls}
          />
        </label>

        {pickPayments && (
          <p role="alert" className="text-sm text-amber-800 dark:text-amber-300">
            {PICK_PAYMENTS_ERROR}{' '}
            <a href="#payment-history" className="underline underline-offset-2">
              Go to Payment history
            </a>
          </p>
        )}

        <div className="flex items-center gap-2">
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
    </>
  );
}

function balanceTone(balance: number): string {
  if (balance >= 0.01) return 'text-orange-600 dark:text-orange-400';
  if (balance <= -0.01) return 'text-amber-600 dark:text-amber-400';
  return 'text-emerald-600 dark:text-emerald-400';
}

function balanceLabel(balance: number, paid: number, short = false): string {
  if (balance >= 0.01) return fmt(balance);
  if (paid === 0) return '—';
  if (balance <= -0.01)
    return short ? `Overpaid ${fmt(-balance)}` : `Overpaid ${fmt(-balance)} · ${fmt(paid)} paid`;
  return 'Fully paid';
}

function Row({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="flex items-center justify-between px-4 py-2.5">
      <span className="text-zinc-500">{label}</span>
      <span className={tone ? `font-semibold ${tone}` : 'text-zinc-800 dark:text-zinc-200'}>
        {value}
      </span>
    </div>
  );
}
