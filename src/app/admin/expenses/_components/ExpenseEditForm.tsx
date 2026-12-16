'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useState, useTransition } from 'react';
import { PaymentModeChips } from '@/components/PaymentModeChips';
import type { ActionResult } from '../actions';

type Option = { id: string; name: string };

export type ExpenseEditValues = {
  id: string;
  expenseTypeId: string;
  typeName: string | null;
  amount: string;
  paymentModeId: string | null;
  spentOn: string;
  description: string | null;
  isInventoryPurchase: boolean;
  itemName: string | null;
  qty: number | null;
};

type Props = {
  expense: ExpenseEditValues;
  /** Non-inventory types only; an inventory purchase keeps its type. */
  expenseTypes: Option[];
  paymentModes: Option[];
  action: (id: string, formData: FormData) => Promise<ActionResult<{ id: string }>>;
};

const labelCls = 'block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1';
const inputCls =
  'w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 placeholder-zinc-400 focus:border-zinc-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100';

/**
 * Admin edit of a logged expense. Uses onSubmit + FormData (not a form
 * `action`) so the inputs keep what was typed when the server returns an error.
 */
export default function ExpenseEditForm({ expense, expenseTypes, paymentModes, action }: Props) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  // Keep the current type in the list even if it has since been deactivated.
  const typeOptions = expenseTypes.some((t) => t.id === expense.expenseTypeId)
    ? expenseTypes
    : [{ id: expense.expenseTypeId, name: expense.typeName ?? 'Current type' }, ...expenseTypes];

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    setError(null);
    startTransition(async () => {
      const result = await action(expense.id, fd);
      if (result.ok) {
        router.push(`/admin/expenses/${expense.id}`);
        router.refresh();
      } else {
        setError(result.error);
      }
    });
  }

  return (
    <form onSubmit={onSubmit} className="max-w-sm space-y-4">
      {error && (
        <p
          role="alert"
          className="rounded-md bg-red-50 px-4 py-3 text-sm text-red-700 dark:bg-red-950/30 dark:text-red-400"
        >
          {error}
        </p>
      )}

      {expense.isInventoryPurchase ? (
        <div className="rounded-md border border-violet-200 bg-violet-50 p-4 text-sm dark:border-violet-800 dark:bg-violet-950/20">
          <input type="hidden" name="expenseTypeId" value={expense.expenseTypeId} />
          <p className="font-medium text-zinc-800 dark:text-zinc-200">
            {expense.typeName ?? '—'} · {expense.itemName ?? '—'} × {expense.qty ?? '—'}
          </p>
          <p className="mt-1 text-xs text-violet-700 dark:text-violet-400">
            Inventory purchase: the type, item and quantity can't be changed here because stock was
            already updated. Fix stock from Inventory if the quantity was wrong.
          </p>
        </div>
      ) : (
        <label className="block">
          <span className={labelCls}>Expense type *</span>
          <select
            name="expenseTypeId"
            required
            defaultValue={expense.expenseTypeId}
            className={inputCls}
          >
            {typeOptions.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
      )}

      <label className="block">
        <span className={labelCls}>Amount (₱) *</span>
        <input
          name="amount"
          type="number"
          step="0.01"
          min="0.01"
          required
          defaultValue={expense.amount}
          className={inputCls}
        />
      </label>

      <fieldset>
        <legend className={labelCls}>Payment method</legend>
        <PaymentModeChips
          name="paymentModeId"
          modes={paymentModes}
          defaultValue={expense.paymentModeId}
          noneLabel="Not specified"
        />
      </fieldset>

      <label className="block">
        <span className={labelCls}>Date *</span>
        <input
          name="spentOn"
          type="date"
          required
          defaultValue={expense.spentOn}
          className={inputCls}
        />
      </label>

      <label className="block">
        <span className={labelCls}>Description</span>
        <textarea
          name="description"
          rows={3}
          maxLength={2000}
          defaultValue={expense.description ?? ''}
          placeholder="Optional notes…"
          className={inputCls}
        />
      </label>

      <label className="block">
        <span className={labelCls}>Reason for the change *</span>
        <textarea
          name="reason"
          rows={2}
          required
          maxLength={500}
          placeholder="e.g. Receipt shows ₱450, not ₱540"
          className={inputCls}
        />
        <span className="mt-1 block text-xs text-zinc-500">
          Saved in the activity log with the old and new values.
        </span>
      </label>

      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={pending}
          className="rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:opacity-80 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
        >
          {pending ? 'Saving…' : 'Save changes'}
        </button>
        <Link
          href={`/admin/expenses/${expense.id}`}
          className="text-sm text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300"
        >
          Cancel
        </Link>
      </div>
    </form>
  );
}
