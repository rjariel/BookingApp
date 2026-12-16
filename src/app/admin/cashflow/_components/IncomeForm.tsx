'use client';

import { useActionState, useEffect, useRef, useState, useTransition } from 'react';
import DateField from '@/components/DateField';
import { createIncomeEntry, type IncomeSourceOption, listIncomeSources } from '../actions';

const peso = (n: number) =>
  `₱${n.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const initialState = { ok: false as boolean | undefined, error: undefined as string | undefined };

export default function IncomeForm({
  defaultDate,
  initialSources,
  lockDate = false,
  onSaved,
}: {
  defaultDate: string;
  /** The default date's bookings, so the list shows without a round trip. */
  initialSources: IncomeSourceOption[];
  /** Record for `defaultDate` only (the Audit day panel), with no date picker. */
  lockDate?: boolean;
  /** Called after a successful save, e.g. to refetch the Audit month. */
  onSaved?: () => void;
}) {
  const [sources, setSources] = useState(initialSources);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [other, setOther] = useState('');
  const [amount, setAmount] = useState('');
  // Once staff type an amount themselves, ticking bookings stops overwriting it.
  const [amountTouched, setAmountTouched] = useState(false);
  const [loading, startLoading] = useTransition();

  const picked = sources.filter((o) => selected.has(o.bookingId));
  const source = [...picked.map((o) => o.label), other.trim()].filter(Boolean).join(', ');

  const [state, formAction, pending] = useActionState(
    async (_prev: typeof initialState, formData: FormData) => {
      if (!formData.get('source')) {
        return { ok: false, error: 'Tick at least one booking, or type the source under Other.' };
      }
      const result = await createIncomeEntry(formData);
      return { ok: result.ok, error: result.ok ? undefined : result.error };
    },
    initialState,
  );

  const formRef = useRef<HTMLFormElement>(null);
  // A ref, so a new callback from a re-render never re-fires the effect for an old save.
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;
  useEffect(() => {
    if (!state.ok) return;
    onSavedRef.current?.();
    formRef.current?.reset();
    setSelected(new Set());
    setOther('');
    setAmount('');
    setAmountTouched(false);
  }, [state]);

  function onDateChange(date: string) {
    setSelected(new Set());
    if (!amountTouched) setAmount('');
    startLoading(async () => setSources(await listIncomeSources(date)));
  }

  function toggle(o: IncomeSourceOption) {
    const next = new Set(selected);
    if (next.has(o.bookingId)) next.delete(o.bookingId);
    else next.add(o.bookingId);
    setSelected(next);
    if (!amountTouched) {
      const cash = sources.filter((s) => next.has(s.bookingId)).reduce((sum, s) => sum + s.cash, 0);
      setAmount(cash > 0 ? cash.toFixed(2) : '');
    }
  }

  return (
    <form ref={formRef} action={formAction} className="space-y-3">
      <div className={lockDate ? '' : 'grid grid-cols-2 gap-3'}>
        {lockDate ? (
          <input type="hidden" name="date" value={defaultDate} />
        ) : (
          <div>
            <label
              htmlFor="income-date"
              className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1"
            >
              Date
            </label>
            <DateField
              id="income-date"
              name="date"
              defaultValue={defaultDate}
              onChange={(v) => onDateChange(v)}
              required
              className="w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:ring-zinc-400"
            />
          </div>
        )}
        <div>
          <label
            htmlFor="income-amount"
            className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1"
          >
            Amount (₱)
          </label>
          <input
            id="income-amount"
            name="amount"
            type="number"
            step="0.01"
            min="0.01"
            placeholder="0.00"
            value={amount}
            onChange={(e) => {
              setAmount(e.target.value);
              setAmountTouched(e.target.value !== '');
            }}
            required
            className="w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 placeholder-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:ring-zinc-400"
          />
        </div>
      </div>

      <fieldset>
        <legend className="mb-1 block text-xs font-medium text-zinc-600 dark:text-zinc-400">
          Source <span className="text-zinc-400">— tick the bookings this cash is from</span>
        </legend>
        <input type="hidden" name="source" value={source} />
        <div
          className={`max-h-56 space-y-0.5 overflow-y-auto rounded-md border border-zinc-200 p-1.5 dark:border-zinc-700 ${loading ? 'opacity-50' : ''}`}
        >
          {sources.length === 0 ? (
            <p className="px-2 py-1.5 text-xs text-zinc-400">
              {loading ? 'Loading bookings…' : 'No bookings on this date. Use Other below.'}
            </p>
          ) : (
            sources.map((o) => (
              <label
                key={o.bookingId}
                className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <input
                  type="checkbox"
                  checked={selected.has(o.bookingId)}
                  onChange={() => toggle(o)}
                  className="h-4 w-4 shrink-0 accent-zinc-900 dark:accent-zinc-100"
                />
                <span className="min-w-0 flex-1 truncate text-zinc-800 dark:text-zinc-200">
                  {o.label}
                </span>
                <span className="shrink-0 text-xs text-zinc-500">
                  {o.cash > 0 ? `${peso(o.cash)} cash` : 'no cash'}
                </span>
              </label>
            ))
          )}
        </div>
        <input
          id="income-source-other"
          type="text"
          value={other}
          onChange={(e) => setOther(e.target.value)}
          placeholder="Other (optional), e.g. Walk-in print"
          aria-label="Other source"
          className="mt-2 w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 placeholder-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:ring-zinc-400"
        />
        {!amountTouched && picked.length > 0 && (
          <p className="mt-1 text-xs text-zinc-500">
            Amount filled from the ticked bookings' cash — change it if the count differs.
          </p>
        )}
      </fieldset>

      <div>
        <label
          htmlFor="income-notes"
          className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1"
        >
          Notes <span className="text-zinc-400">(optional)</span>
        </label>
        <textarea
          id="income-notes"
          name="notes"
          rows={2}
          className="w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 placeholder-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:ring-zinc-400"
        />
      </div>

      {state.error && <p className="text-xs text-red-500">{state.error}</p>}
      {state.ok && (
        <p className="text-xs text-emerald-600 dark:text-emerald-400">Income recorded.</p>
      )}

      <button
        type="submit"
        disabled={pending}
        className="rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white transition-opacity hover:opacity-80 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
      >
        {pending ? 'Saving…' : 'Record income'}
      </button>
    </form>
  );
}
