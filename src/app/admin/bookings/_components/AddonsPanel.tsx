'use client';

import { useActionState, useState } from 'react';
import DateField from '@/components/DateField';
import { PaymentModeChips } from '@/components/PaymentModeChips';
import {
  editsRecorded,
  isUnchangedLine,
  linePaymentError,
  methodDeltas,
  round2,
  shownTotals,
  submittedTotals,
} from '@/lib/addon-payments';
import { defaultPaidOn } from '@/lib/booking-timing';
import { phDateStr } from '@/lib/timezone';

type AddonOption = { id: string; name: string; price: string };
/** A line on the booking, with how it was paid (spread from the ledger when older). */
type CurrentAddon = {
  addonId: string;
  name: string;
  qty: number;
  unitPrice: string;
  modeId: string | null;
  paid: number;
  /** Each method that paid this line (several for older split payments). */
  parts: { modeId: string | null; amount: number }[];
};
type PaymentMode = { id: string; name: string };
type Result = { ok: boolean; error?: string; data?: { status?: 'saved' | 'requested' } };
type State = Result | null;

type Line = Omit<CurrentAddon, 'paid' | 'parts'> & { paid: string };

type Props = {
  currentAddons: CurrentAddon[];
  /** Every active add-on the studio offers. */
  allAddons: AddonOption[];
  paymentModes: PaymentMode[];
  /** The session's date ("YYYY-MM-DD", PH), used to default "Date paid". */
  sessionDate: string;
  /** Changing the add-on lines follows `canEditBookingAddons`; payments are always allowed. */
  canEditItems: boolean;
  /** Admins correct a recorded payment here (with a reason); staff use Change payment method. */
  isAdmin: boolean;
  action: (formData: FormData) => Promise<Result | undefined>;
};

const fmt = (n: number) => `₱${n.toLocaleString('en-PH', { minimumFractionDigits: 2 })}`;

const inputCls =
  'w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 placeholder-zinc-400 focus:border-zinc-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100';

const num = (s: string) => parseFloat(s) || 0;
const lineTotal = (l: { unitPrice: string; qty: number }) =>
  round2(parseFloat(l.unitPrice) * l.qty);

/**
 * Add-ons, paid line by line: each line is an add-on, its quantity, total,
 * how it was paid ("Not paid yet" = later) and the amount paid. Saved by
 * `saveAddonLines`, which records new money per method in the ledger.
 */
export default function AddonsPanel({
  currentAddons,
  allAddons,
  paymentModes,
  sessionDate,
  canEditItems,
  isAdmin,
  action,
}: Props) {
  const [open, setOpen] = useState(false);
  const toLines = (list: CurrentAddon[]): Line[] =>
    list.map(({ parts: _parts, ...l }) => ({ ...l, paid: l.paid ? String(l.paid) : '0' }));
  const [lines, setLines] = useState<Line[]>(() => toLines(currentAddons));
  const todayPh = phDateStr();
  const [paidOn, setPaidOn] = useState(() => defaultPaidOn(sessionDate, todayPh));
  const modeName = (id: string | null) => paymentModes.find((m) => m.id === id)?.name ?? '—';

  const [state, formAction, saving] = useActionState(async (_prev: State, fd: FormData) => {
    fd.set(
      'linesJson',
      JSON.stringify(
        lines.map((l) => ({
          addonId: l.addonId,
          qty: l.qty,
          modeId: num(l.paid) > 0 ? l.modeId : null,
          paid: num(l.paid),
        })),
      ),
    );
    const result = await action(fd);
    if (result?.ok) setOpen(false);
    return result ?? null;
  }, null);

  const savedTotal = currentAddons.reduce((s, l) => s + lineTotal(l), 0);
  const savedPaid = currentAddons.reduce((s, l) => s + l.paid, 0);

  if (!open) {
    const balance = round2(savedTotal - savedPaid);
    return (
      <>
        {currentAddons.length > 0 ? (
          <ul className="mb-3 divide-y divide-blue-100 rounded-md border border-blue-200/60 bg-white text-sm dark:divide-blue-900/40 dark:border-blue-900/40 dark:bg-zinc-950">
            {currentAddons.map((l) => {
              const due = round2(lineTotal(l) - l.paid);
              return (
                <li key={l.addonId} className="flex items-start justify-between gap-3 px-4 py-2">
                  <span className="text-zinc-800 dark:text-zinc-200">
                    {l.name}
                    <span className="ml-1.5 text-xs text-zinc-500">
                      {l.qty} × {fmt(parseFloat(l.unitPrice))}
                    </span>
                    <span className="block text-xs text-zinc-500">
                      {l.paid > 0
                        ? l.parts.map((p) => `${modeName(p.modeId)} ${fmt(p.amount)}`).join(' · ')
                        : 'Not paid yet'}
                      {l.paid > 0 && due >= 0.01 && (
                        <span className="text-orange-600 dark:text-orange-400">
                          {' '}
                          · {fmt(due)} due
                        </span>
                      )}
                    </span>
                  </span>
                  <span className="text-zinc-800 dark:text-zinc-200">{fmt(lineTotal(l))}</span>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="mb-3 text-sm text-zinc-500">No add-ons yet.</p>
        )}
        <div className="mb-3 divide-y divide-blue-100 rounded-md border border-blue-200/60 bg-white text-sm dark:divide-blue-900/40 dark:border-blue-900/40 dark:bg-zinc-950">
          <Row label="Add-ons total" value={fmt(savedTotal)} />
          <Row label="Paid" value={fmt(savedPaid)} />
          <Row
            label="Add-ons balance"
            value={balanceLabel(balance, savedPaid)}
            tone={balanceTone(balance)}
          />
        </div>
        <button
          type="button"
          onClick={() => {
            setLines(toLines(currentAddons));
            setPaidOn(defaultPaidOn(sessionDate, phDateStr()));
            setOpen(true);
          }}
          className="rounded-md bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white transition-opacity hover:opacity-90 dark:bg-emerald-500"
        >
          {currentAddons.length > 0 ? 'Update add-ons & payment' : '+ Add add-ons'}
        </button>
      </>
    );
  }

  const total = round2(lines.reduce((s, l) => s + lineTotal(l), 0));
  const paidNow = round2(lines.reduce((s, l) => s + num(l.paid), 0));
  const balance = round2(total - paidNow);
  // What is recorded now, per method (the ledger, as spread over the lines),
  // vs. what the lines say; a line left as shown keeps its recorded methods.
  const submitted = lines.map((l) => ({
    addonId: l.addonId,
    modeId: num(l.paid) > 0 ? l.modeId : null,
    paid: num(l.paid),
  }));
  const shownById = new Map(currentAddons.map((c) => [c.addonId, c]));
  const deltas = methodDeltas(
    shownTotals(currentAddons),
    submittedTotals(submitted, currentAddons),
  );
  const collecting = deltas.filter((d) => d.amount > 0);
  const correcting = editsRecorded(deltas);
  const available = allAddons.filter((a) => !lines.some((l) => l.addonId === a.id));
  const lineError = lines
    .map((l, i) =>
      linePaymentError({
        name: l.name,
        total: lineTotal(l),
        modeId: l.modeId,
        paid: num(l.paid),
        unchanged: isUnchangedLine(submitted[i] ?? { ...l, paid: 0 }, shownById.get(l.addonId)),
      }),
    )
    .find(Boolean);

  const update = (addonId: string, patch: Partial<Line>) =>
    setLines((prev) => prev.map((l) => (l.addonId === addonId ? { ...l, ...patch } : l)));

  return (
    <form
      action={formAction}
      className="space-y-4 rounded-md border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-700 dark:bg-zinc-900/50"
    >
      {state && !state.ok && (
        <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/30 dark:text-red-400">
          {state.error}
        </p>
      )}

      {lines.length === 0 && (
        <p className="text-sm text-zinc-400">No add-ons yet. Pick one below.</p>
      )}

      {lines.map((l) => {
        const t = lineTotal(l);
        const p = num(l.paid);
        return (
          <fieldset
            key={l.addonId}
            className="space-y-3 rounded-md border border-zinc-200 bg-white p-3 dark:border-zinc-700 dark:bg-zinc-950"
          >
            <legend className="sr-only">{l.name}</legend>
            <div className="flex items-center gap-3 text-sm">
              <span className="min-w-0 flex-1 font-medium text-zinc-800 dark:text-zinc-200">
                {l.name}
                <span className="ml-1.5 text-xs font-normal text-zinc-500">
                  {fmt(parseFloat(l.unitPrice))} each
                </span>
              </span>
              {canEditItems ? (
                <input
                  type="number"
                  min="1"
                  value={l.qty}
                  onChange={(e) => {
                    const qty = Math.max(1, parseInt(e.currentTarget.value, 10) || 1);
                    const newTotal = round2(parseFloat(l.unitPrice) * qty);
                    // A fully paid line stays fully paid when its quantity changes.
                    const wasFull = l.modeId && Math.abs(p - t) < 0.005;
                    update(l.addonId, { qty, ...(wasFull && { paid: String(newTotal) }) });
                  }}
                  aria-label={`Quantity of ${l.name}`}
                  className="w-14 rounded border border-zinc-300 bg-white px-2 py-1 text-center text-sm dark:border-zinc-600 dark:bg-zinc-900"
                />
              ) : (
                <span className="text-zinc-500">× {l.qty}</span>
              )}
              <span className="w-24 text-right font-semibold text-zinc-800 dark:text-zinc-200">
                {fmt(t)}
              </span>
              {canEditItems && (
                <button
                  type="button"
                  onClick={() => setLines((prev) => prev.filter((x) => x.addonId !== l.addonId))}
                  aria-label={`Remove ${l.name}`}
                  className="rounded px-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-red-600 dark:hover:bg-zinc-800"
                >
                  ✕
                </button>
              )}
            </div>

            <div>
              <p className="mb-1 text-xs font-medium text-zinc-500">Payment method</p>
              <PaymentModeChips
                name={`mode-${l.addonId}`}
                modes={paymentModes}
                noneLabel="Not paid yet"
                value={p > 0 || l.modeId ? l.modeId : ''}
                onChange={(modeId) =>
                  update(
                    l.addonId,
                    modeId
                      ? { modeId, paid: p > 0 ? l.paid : String(t) }
                      : { modeId: null, paid: '0' },
                  )
                }
                size="sm"
              />
            </div>

            {l.modeId && (
              <label className="block">
                <span className="mb-1 flex items-baseline justify-between gap-3 text-xs font-medium text-zinc-500">
                  <span>Amount paid (₱)</span>
                  {Math.abs(p - t) >= 0.005 && (
                    <button
                      type="button"
                      onClick={() => update(l.addonId, { paid: String(t) })}
                      className="font-semibold text-emerald-700 hover:underline dark:text-emerald-400"
                    >
                      Paid in full ({fmt(t)})
                    </button>
                  )}
                </span>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  max={t}
                  value={l.paid}
                  onChange={(e) => update(l.addonId, { paid: e.target.value })}
                  aria-label={`Amount paid for ${l.name}`}
                  className={inputCls}
                />
                {p < t - 0.005 && (
                  <span className="mt-1 block text-xs text-orange-600 dark:text-orange-400">
                    {fmt(round2(t - p))} still due on this add-on
                  </span>
                )}
              </label>
            )}
          </fieldset>
        );
      })}

      {canEditItems ? (
        available.length > 0 && (
          <select
            value=""
            onChange={(e) => {
              const addon = allAddons.find((a) => a.id === e.target.value);
              if (addon) {
                setLines((prev) => [
                  ...prev,
                  {
                    addonId: addon.id,
                    name: addon.name,
                    qty: 1,
                    unitPrice: addon.price,
                    modeId: null,
                    paid: '0',
                  },
                ]);
              }
            }}
            aria-label="Add another add-on"
            className={inputCls}
          >
            <option value="">
              {lines.length > 0 ? '+ Add another add-on…' : '+ Add an add-on…'}
            </option>
            {available.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} — {fmt(parseFloat(a.price))}
              </option>
            ))}
          </select>
        )
      ) : (
        <p className="text-xs text-zinc-500">
          Add-ons can't be changed on a cancelled, no-show or rebooked booking. You can still record
          a payment.
        </p>
      )}

      <div className="grid grid-cols-3 gap-2 rounded-md bg-zinc-100 px-3 py-2 text-xs dark:bg-zinc-800">
        <div>
          <p className="text-zinc-500">Add-ons total</p>
          <p className="font-semibold text-zinc-800 dark:text-zinc-200">{fmt(total)}</p>
        </div>
        <div>
          <p className="text-zinc-500">Paid</p>
          <p className="font-semibold text-zinc-800 dark:text-zinc-200">{fmt(paidNow)}</p>
        </div>
        <div>
          <p className="text-zinc-500">Balance after saving</p>
          <p className={`font-semibold ${balanceTone(balance)}`}>
            {balanceLabel(balance, paidNow, true)}
          </p>
        </div>
      </div>

      {collecting.length > 0 && (
        <p className="text-xs text-emerald-700 dark:text-emerald-400">
          Collecting now:{' '}
          {collecting.map((d) => `${modeName(d.modeId)} ${fmt(d.amount)}`).join(' · ')}
        </p>
      )}

      {correcting &&
        (isAdmin ? (
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-amber-700 dark:text-amber-400">
              This lowers or moves a payment already recorded. Reason (required)
            </span>
            <textarea
              name="changeReason"
              rows={2}
              required
              minLength={3}
              maxLength={500}
              className={inputCls}
            />
          </label>
        ) : (
          <p role="alert" className="text-sm text-amber-800 dark:text-amber-300">
            This lowers or moves an add-ons payment already recorded. Use{' '}
            <a href="#payment-history" className="underline underline-offset-2">
              Change payment method
            </a>{' '}
            under Payment history, or ask an admin.
          </p>
        ))}

      {collecting.length > 0 && (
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
      )}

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

      {lineError && <p className="text-sm text-red-600 dark:text-red-400">{lineError}</p>}

      <div className="flex items-center gap-2">
        <button
          type="submit"
          disabled={saving || Boolean(lineError) || (correcting && !isAdmin)}
          className="rounded-md bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white hover:opacity-80 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
        >
          {saving ? 'Saving…' : 'Save'}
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
  );
}

function balanceTone(balance: number): string {
  if (balance >= 0.01) return 'text-orange-600 dark:text-orange-400';
  return 'text-emerald-600 dark:text-emerald-400';
}

function balanceLabel(balance: number, paid: number, short = false): string {
  if (balance >= 0.01) return fmt(balance);
  if (paid === 0) return '—';
  return short ? 'Fully paid' : 'Fully paid';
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
