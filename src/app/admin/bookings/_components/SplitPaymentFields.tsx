'use client';

import { useId, useState } from 'react';
import { MAX_SPLITS } from '@/lib/payment-splits';

type PaymentMode = { id: string; name: string };
type Line = { key: number; modeId: string; amount: string };

const fmt = (n: number) => `₱${n.toLocaleString('en-PH', { minimumFractionDigits: 2 })}`;

const fieldCls =
  'rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-sm text-zinc-900 focus:border-zinc-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100';

/**
 * "Paid with more than one method": split the money being collected now
 * between the main method (picked above) and up to MAX_SPLITS others, e.g.
 * ₱150 GCash + ₱100 cash. Posts `paymentSplits` (JSON); the main method keeps
 * the rest. Only shown while money is being collected (`collecting` > 0).
 */
export function SplitPaymentFields({
  collecting,
  mainModeId,
  modes,
}: {
  /** New total paid − paid before. */
  collecting: number;
  mainModeId: string | null;
  modes: PaymentMode[];
}) {
  const [lines, setLines] = useState<Line[]>([]);
  const [nextKey, setNextKey] = useState(1);
  const baseId = useId();

  if (collecting < 0.01) return null;

  const addLine = () => {
    setLines((prev) => [...prev, { key: nextKey, modeId: '', amount: '' }]);
    setNextKey((k) => k + 1);
  };
  const update = (key: number, patch: Partial<Line>) =>
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  if (lines.length === 0) {
    return (
      <button
        type="button"
        onClick={addLine}
        className="text-xs font-semibold text-blue-700 hover:underline dark:text-blue-400"
      >
        + Paid with more than one method? Split it
      </button>
    );
  }

  const nameOf = (id: string | null) => modes.find((m) => m.id === id)?.name;
  const parts = lines.reduce((sum, l) => sum + (parseFloat(l.amount) || 0), 0);
  const rest = Math.round((collecting - parts) * 100) / 100;
  const filled = lines.filter((l) => l.modeId && (parseFloat(l.amount) || 0) > 0);
  const clash = !!mainModeId && lines.some((l) => l.modeId === mainModeId);

  return (
    <fieldset className="space-y-2 rounded-md border border-blue-200 bg-blue-50/60 p-3 dark:border-blue-900/50 dark:bg-blue-950/20">
      <legend className="px-1 text-xs font-medium text-zinc-600 dark:text-zinc-300">
        Split the {fmt(collecting)} being collected now
      </legend>
      <input
        type="hidden"
        name="paymentSplits"
        value={JSON.stringify(
          filled.map((l) => ({ modeId: l.modeId, amount: parseFloat(l.amount) })),
        )}
      />
      {lines.map((l, i) => {
        const taken = new Set(
          lines
            .filter((o) => o.key !== l.key)
            .map((o) => o.modeId)
            .concat(mainModeId ?? []),
        );
        return (
          <div key={l.key} className="flex flex-wrap items-center gap-2">
            <label className="sr-only" htmlFor={`${baseId}-amt-${l.key}`}>
              Split {i + 1} amount
            </label>
            <input
              id={`${baseId}-amt-${l.key}`}
              type="number"
              inputMode="decimal"
              step="0.01"
              min="0.01"
              required
              placeholder="₱ amount"
              value={l.amount}
              onChange={(e) => update(l.key, { amount: e.target.value })}
              className={`w-32 ${fieldCls}`}
            />
            <label className="sr-only" htmlFor={`${baseId}-mode-${l.key}`}>
              Split {i + 1} method
            </label>
            <select
              id={`${baseId}-mode-${l.key}`}
              required
              value={l.modeId}
              onChange={(e) => update(l.key, { modeId: e.target.value })}
              className={`min-w-0 flex-1 ${fieldCls}`}
            >
              <option value="">Method…</option>
              {modes
                .filter((m) => !taken.has(m.id) || m.id === l.modeId)
                .map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
            </select>
            <button
              type="button"
              onClick={() => setLines((prev) => prev.filter((o) => o.key !== l.key))}
              aria-label={`Remove split ${i + 1}`}
              className="rounded px-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-red-600 dark:hover:bg-zinc-800"
            >
              ✕
            </button>
          </div>
        );
      })}
      {lines.length < MAX_SPLITS && (
        <button
          type="button"
          onClick={addLine}
          className="text-xs font-semibold text-blue-700 hover:underline dark:text-blue-400"
        >
          + Add another method
        </button>
      )}
      <p aria-live="polite" className="text-xs">
        {rest < 0.01 ? (
          <span className="text-red-600 dark:text-red-400">
            The split amounts must be less than {fmt(collecting)}; the rest goes to the main method.
          </span>
        ) : clash ? (
          <span className="text-red-600 dark:text-red-400">
            The main method is also used in a split. Pick a different method.
          </span>
        ) : (
          <span className="text-zinc-600 dark:text-zinc-300">
            <span className="font-medium">{nameOf(mainModeId) ?? 'Main method'}</span> {fmt(rest)}
            {filled.map((l) => (
              <span key={l.key}>
                {' · '}
                <span className="font-medium">{nameOf(l.modeId)}</span> {fmt(parseFloat(l.amount))}
              </span>
            ))}
          </span>
        )}
      </p>
    </fieldset>
  );
}
