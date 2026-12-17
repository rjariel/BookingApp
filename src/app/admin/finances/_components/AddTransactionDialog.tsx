'use client';

import Link from 'next/link';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { canLeave, SIDE_DRAWER } from '@/components/side-drawer';
import CashAdvanceForm, { type StaffOption } from '../../cashflow/_components/CashAdvanceForm';
import CashReportForm from '../../cashflow/_components/CashReportForm';
import IncomeForm from '../../cashflow/_components/IncomeForm';
import WithdrawalForm from '../../cashflow/_components/WithdrawalForm';
import type { IncomeSourceOption } from '../../cashflow/actions';
import ExpenseForm from '../../expenses/_components/ExpenseForm';
import { createExpense } from '../../expenses/actions';

export type AddType = 'income' | 'eod' | 'expense' | 'cash_in' | 'withdrawal' | 'advance';

type Option = { id: string; name: string };

const ICON_PATHS: Record<AddType, ReactNode> = {
  // trending up
  income: <path d="M3 17l6-6 4 4 8-8M15 7h6v6" />,
  // clipboard check
  eod: (
    <>
      <path d="M9 4h6v3H9zM7 5H5v16h14V5h-2" />
      <path d="M9 14l2 2 4-4" />
    </>
  ),
  // receipt
  expense: (
    <>
      <path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" />
      <path d="M9 8h6M9 12h6" />
    </>
  ),
  // arrow into tray
  cash_in: (
    <>
      <path d="M12 3v11M8 10l4 4 4-4" />
      <path d="M4 15v5h16v-5" />
    </>
  ),
  // arrow out of tray
  withdrawal: (
    <>
      <path d="M12 14V3M8 7l4-4 4 4" />
      <path d="M4 15v5h16v-5" />
    </>
  ),
  // person
  advance: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c0-4 3.5-6 8-6s8 2 8 6" />
    </>
  ),
};

const LABELS: Record<AddType, string> = {
  income: 'Income',
  eod: 'EOD',
  expense: 'Expenses',
  cash_in: 'Cash In',
  withdrawal: 'Withdrawal',
  advance: 'Cash advance',
};

/**
 * One "+ Add Transaction" button for every kind of money record, in a drawer
 * that slides in from the right (like the Audit day drawer). Each type
 * shows its own existing form (same fields, validation and permissions as
 * before); a first save goes straight in, no approval.
 */
export default function AddTransactionDialog({
  types,
  initialType,
  today,
  incomeSources,
  eodToday,
  expenseTypes,
  paymentModes,
  inventoryItems,
  staffOptions,
}: {
  /** The types this person may add. */
  types: AddType[];
  /** Open on load with this type (from `?add=`, e.g. the old Log expense link). */
  initialType?: AddType | null;
  today: string;
  incomeSources: IncomeSourceOption[];
  /** Today's EOD for this person: saved already, or confirmed by an admin. */
  eodToday: { amount: string | null; locked: boolean };
  expenseTypes: (Option & { isInventoryPurchase: boolean })[];
  paymentModes: Option[];
  inventoryItems: Option[];
  /** Who a cash advance can be recorded for. */
  staffOptions: StaffOption[];
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const uid = useId();
  const first = types.find((t) => t !== 'income') ?? types[0] ?? 'expense';
  const [type, setType] = useState<AddType>(
    initialType && types.includes(initialType) ? initialType : first,
  );
  // Remount the form on every open so it starts empty.
  const [formKey, setFormKey] = useState(0);
  // Set when the user types in the form; cleared when it resets (saved) or is swapped.
  const dirty = useRef(false);

  const open = (t?: AddType) => {
    if (t) setType(t);
    dirty.current = false;
    setFormKey((k) => k + 1);
    dialogRef.current?.showModal();
  };

  const close = () => {
    if (canLeave(dirty.current, dialogRef.current)) dialogRef.current?.close();
  };

  // `?add=expense` (the old "Log expense" link) opens it once on arrival; a
  // refresh after saving must not reopen it.
  const autoOpened = useRef(false);
  const openOnArrival = Boolean(initialType && types.includes(initialType));
  useEffect(() => {
    if (openOnArrival && !autoOpened.current) {
      autoOpened.current = true;
      dialogRef.current?.showModal();
    }
  }, [openOnArrival]);

  if (types.length === 0) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => open()}
        className="rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:opacity-80 dark:bg-zinc-100 dark:text-zinc-900"
      >
        + Add Transaction
      </button>

      {/* biome-ignore lint/a11y/useKeyWithClickEvents: backdrop click is a mouse shortcut; Esc and the Close button cover the keyboard */}
      <dialog
        ref={dialogRef}
        aria-labelledby={`${uid}-title`}
        onClick={(e) => {
          if (e.target === e.currentTarget) close();
        }}
        onCancel={(e) => {
          if (!canLeave(dirty.current, dialogRef.current)) e.preventDefault();
        }}
        className={`${SIDE_DRAWER} bg-white text-zinc-900 backdrop:bg-black/50 sm:border-zinc-200 dark:bg-zinc-950 dark:text-zinc-100 dark:sm:border-zinc-800`}
      >
        <div className="flex h-dvh flex-col">
          <header className="flex items-center justify-between gap-4 border-b border-zinc-200 px-5 py-4 dark:border-zinc-800">
            <h2 id={`${uid}-title`} className="text-base font-semibold">
              Add transaction
            </h2>
            <button
              type="button"
              onClick={close}
              aria-label="Close"
              className="-m-1 rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-900 dark:hover:text-zinc-200"
            >
              <svg
                viewBox="0 0 24 24"
                className="h-5 w-5"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                aria-hidden="true"
              >
                <path d="M6 6l12 12M18 6 6 18" />
              </svg>
            </button>
          </header>

          <div className="flex-1 space-y-5 overflow-y-auto overscroll-contain p-5">
            <fieldset>
              <legend className="mb-2 text-xs font-medium text-zinc-600 dark:text-zinc-400">
                Transaction type
              </legend>
              <div className={`grid gap-2 ${types.length === 4 ? 'grid-cols-2' : 'grid-cols-3'}`}>
                {types.map((t) => {
                  const selected = t === type;
                  return (
                    <label
                      key={t}
                      className={`flex cursor-pointer flex-col items-center gap-1 rounded-md border px-2 py-2.5 text-xs font-medium transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-zinc-900 dark:has-[:focus-visible]:ring-zinc-300 ${
                        selected
                          ? 'border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900'
                          : 'border-zinc-200 text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-900'
                      }`}
                    >
                      <input
                        type="radio"
                        name={`${uid}-type`}
                        value={t}
                        checked={selected}
                        onChange={() => {
                          setType(t);
                          dirty.current = false;
                          setFormKey((k) => k + 1);
                        }}
                        className="sr-only"
                      />
                      <svg
                        viewBox="0 0 24 24"
                        className="h-5 w-5"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        {ICON_PATHS[t]}
                      </svg>
                      {LABELS[t]}
                    </label>
                  );
                })}
              </div>
            </fieldset>

            <div
              key={`${type}-${formKey}`}
              onInput={() => {
                dirty.current = true;
              }}
              onReset={() => {
                dirty.current = false;
              }}
            >
              {type === 'income' && (
                <div className="space-y-3 text-sm">
                  <p className="text-zinc-600 dark:text-zinc-400">
                    Income is the booking payment ledger, so it's recorded on the booking: open the
                    booking and use <span className="font-medium">Record payment</span>. That keeps
                    the booking's balance, add-ons and split payments right.
                  </p>
                  <Link
                    href="/admin/bookings"
                    className="inline-block rounded-md border border-zinc-200 px-3 py-1.5 font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-900"
                  >
                    Go to bookings
                  </Link>
                </div>
              )}

              {type === 'eod' &&
                (eodToday.locked ? (
                  <p className="text-sm text-zinc-600 dark:text-zinc-400">
                    An admin already confirmed today's EOD on the Audit page.
                  </p>
                ) : eodToday.amount !== null ? (
                  <p className="text-sm text-zinc-600 dark:text-zinc-400">
                    You saved today's EOD (₱
                    {parseFloat(eodToday.amount).toLocaleString('en-PH', {
                      minimumFractionDigits: 2,
                    })}
                    ). To correct it, use <span className="font-medium">Edit</span> on it in
                    Transactions.
                  </p>
                ) : (
                  <div className="space-y-2">
                    <p className="text-xs text-zinc-500">Today's cash count, {today}.</p>
                    <CashReportForm defaultDate={today} />
                  </div>
                ))}

              {type === 'expense' && (
                <ExpenseForm
                  action={async (fd) => {
                    const r = await createExpense(fd);
                    return r.ok ? { ok: true, data: undefined } : r;
                  }}
                  expenseTypes={expenseTypes}
                  paymentModes={paymentModes}
                  inventoryItems={inventoryItems}
                  submitLabel="Save expense"
                  resetOnSuccess
                />
              )}

              {type === 'cash_in' && (
                <IncomeForm defaultDate={today} initialSources={incomeSources} />
              )}

              {type === 'withdrawal' && <WithdrawalForm defaultDate={today} />}

              {type === 'advance' && (
                <div className="space-y-3">
                  <p className="text-xs text-zinc-500">
                    A loan to staff, or a repayment. Balances are in Overview, under Staff cash
                    advances.
                  </p>
                  <CashAdvanceForm defaultDate={today} staffOptions={staffOptions} />
                </div>
              )}
            </div>
          </div>
        </div>
      </dialog>
    </>
  );
}
