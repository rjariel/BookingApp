'use client';

import { usePathname, useRouter } from 'next/navigation';
import { type FormEvent, useId, useRef, useState, useTransition } from 'react';
import DateField from '@/components/DateField';
import { PaymentModeChips } from '@/components/PaymentModeChips';
import { canLeave, DrawerHeader, SIDE_DRAWER } from '@/components/side-drawer';
import {
  CASH_EDIT_FIELD_LABELS,
  CASH_EDIT_KIND_LABELS,
  type CashEditChange,
  type CashEditKind,
  type CashEditValues,
  diffCashEdit,
  type EditOptions,
  normalizeAmount,
  normalizeText,
  showEditValue,
} from '@/lib/cash-edits';
import { deleteExpense, submitCashEdit } from '../edit-actions';

const INPUT =
  'w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 placeholder-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:ring-zinc-400';
const LABEL = 'block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1';

const money = (v: string | null | undefined) =>
  `₱${parseFloat(v ?? '0').toLocaleString('en-PH', { minimumFractionDigits: 2 })}`;

export type { EditOptions, Option } from '@/lib/cash-edits';

/** The values typed into the form, shaped like the saved ones so they diff cleanly. */
function typedValues(kind: CashEditKind, fd: FormData, saved: CashEditValues): CashEditValues {
  const text = (name: string) => {
    const v = fd.get(name);
    return typeof v === 'string' ? v : '';
  };
  const amount = text('amount');
  const values: CashEditValues = {
    date: kind === 'cash_report' ? (saved.date ?? null) : text('date') || null,
    amount: amount === '' ? null : normalizeAmount(amount),
  };
  if (kind === 'expense') {
    values.expenseTypeId = text('expenseTypeId') || null;
    values.paymentModeId = normalizeText(text('paymentModeId'));
    values.description = normalizeText(text('description'));
    return values;
  }
  values.notes = normalizeText(text('notes'));
  if (kind === 'cash_income') values.source = normalizeText(text('source'));
  if (kind === 'cash_withdrawal') values.reason = normalizeText(text('reason'));
  return values;
}

/**
 * Change a saved Finance entry. Step 1 edits the fields; Save changes opens a
 * review step with only the changed fields and a required reason. `direct`
 * (admins) saves it at once; otherwise it's a request an admin approves.
 * Slides in from the right, like Finance's Add Transaction.
 */
export default function EditEntryDialog({
  kind,
  id,
  values,
  pending,
  maxDate,
  triggerLabel,
  options,
  categoryLocked,
  direct = false,
}: {
  kind: CashEditKind;
  id: string;
  /** The entry as saved. */
  values: CashEditValues;
  /** Your own change already waiting for approval, if any. */
  pending?: CashEditValues | null;
  /** Latest date allowed (today, PH time). */
  maxDate: string;
  triggerLabel?: string;
  /** Expense categories (non-inventory, plus the current one) and payment methods. */
  options?: EditOptions;
  /** Inventory purchase: its category can't change. */
  categoryLocked?: boolean;
  /** Admin: the change saves at once instead of going for approval. */
  direct?: boolean;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  // 'delete': admins removing an expense that should never have been saved (note required).
  const [step, setStep] = useState<'edit' | 'review' | 'delete'>('edit');
  const router = useRouter();
  const pathname = usePathname();
  const [changes, setChanges] = useState<CashEditChange[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<'saved' | 'requested' | null>(null);
  const [busy, startTransition] = useTransition();
  const uid = useId();
  // Set when the user types in the form; cleared on open.
  const dirty = useRef(false);

  // Start from your waiting change, so you can tweak it rather than retype it.
  const start = pending ?? values;

  const open = () => {
    setError(null);
    setStep('edit');
    formRef.current?.reset();
    dirty.current = false;
    dialogRef.current?.showModal();
  };

  const mayClose = () => !busy && canLeave(dirty.current, dialogRef.current);
  const close = () => {
    if (mayClose()) dialogRef.current?.close();
  };

  // onSubmit, not `action`: React resets an action form after every submit,
  // which would wipe what was typed whenever the server refuses it.
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    setError(null);

    if (step === 'delete') {
      startTransition(async () => {
        const res = await deleteExpense(formData);
        if (!res.ok) {
          setError(res.error);
          return;
        }
        dirty.current = false;
        dialogRef.current?.close();
        // The expense's own page is gone; a list just reloads without the row.
        if (pathname.startsWith('/admin/expenses/')) {
          router.replace('/admin/finances?tab=transactions&type=expense');
        } else {
          router.refresh();
        }
      });
      return;
    }

    if (step === 'edit') {
      const diff = diffCashEdit(kind, values, typedValues(kind, formData, values));
      if (diff.length === 0) {
        setError('Nothing changed.');
        return;
      }
      setChanges(diff);
      setStep('review');
      return;
    }

    startTransition(async () => {
      const res = await submitCashEdit(formData);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      dialogRef.current?.close();
      setSent(res.data.status);
    });
  };

  const editing = step === 'edit';
  const deleting = step === 'delete';
  // Admins only; an inventory purchase's stock was already added, so it stays.
  const canDelete = direct && kind === 'expense' && !categoryLocked;

  return (
    <>
      <button
        type="button"
        onClick={open}
        className="text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
      >
        {triggerLabel ?? 'Edit'}
      </button>
      {sent && (
        <span className="ml-2 text-xs text-emerald-600 dark:text-emerald-400">
          {sent === 'saved' ? 'Saved' : 'Sent for approval'}
        </span>
      )}

      {/* biome-ignore lint/a11y/useKeyWithClickEvents: backdrop click is a mouse shortcut; Esc and the Close button cover the keyboard */}
      <dialog
        ref={dialogRef}
        aria-labelledby={`${uid}-title`}
        onClick={(e) => {
          if (e.target === e.currentTarget) close();
        }}
        onCancel={(e) => {
          if (!mayClose()) e.preventDefault();
        }}
        className={`${SIDE_DRAWER} whitespace-normal bg-white text-zinc-900 backdrop:bg-black/50 sm:border-zinc-200 dark:bg-zinc-950 dark:text-zinc-100 dark:sm:border-zinc-800`}
      >
        <form
          ref={formRef}
          onSubmit={submit}
          onInput={() => {
            dirty.current = true;
          }}
          className="flex h-dvh flex-col"
        >
          <input type="hidden" name="kind" value={kind} />
          <input type="hidden" name="id" value={id} />
          <DrawerHeader
            titleId={`${uid}-title`}
            title={
              deleting
                ? 'Delete expense'
                : editing
                  ? `Edit ${CASH_EDIT_KIND_LABELS[kind].toLowerCase()}${values.date ? `, ${values.date}` : ''}`
                  : direct
                    ? 'Confirm change'
                    : 'Request Transaction Change'
            }
            onClose={close}
          />

          <div className="flex-1 space-y-4 overflow-y-auto overscroll-contain p-5">
            <div>
              <p className="text-xs text-zinc-500">
                {deleting
                  ? `Delete this ${money(values.amount)} expense${values.date ? ` from ${values.date}` : ''}? It's removed from Finance, Audit and Reports right away, and waiting Daily Closings are checked again. The entry and your note stay in the activity log.`
                  : editing
                    ? `Saved: ${money(values.amount)}.${direct ? '' : ' Changes to saved records need admin approval.'}`
                    : direct
                      ? 'This saves right away and is logged with your reason.'
                      : 'Changes to existing financial records require admin approval. Please provide a reason for this update.'}
              </p>
              {editing && pending && (
                <p className="mt-2 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
                  You already asked to change it. Sending again replaces that request.
                </p>
              )}
            </div>

            {/* Step 1 fields stay mounted (hidden) on step 2 so they're submitted. */}
            <div className={editing ? 'space-y-4' : 'hidden'}>
              {kind !== 'cash_report' && (
                <div>
                  <label htmlFor={`${uid}-date`} className={LABEL}>
                    Date
                  </label>
                  <DateField
                    id={`${uid}-date`}
                    name="date"
                    max={maxDate}
                    defaultValue={start.date ?? ''}
                    required
                    className={INPUT}
                  />
                </div>
              )}

              <div>
                <label htmlFor={`${uid}-amount`} className={LABEL}>
                  {kind === 'cash_report' ? 'Cash on hand (₱)' : 'Amount (₱)'}
                </label>
                <input
                  id={`${uid}-amount`}
                  name="amount"
                  type="number"
                  step="0.01"
                  min={kind === 'cash_report' ? '0' : '0.01'}
                  defaultValue={start.amount ?? ''}
                  required
                  className={INPUT}
                />
              </div>

              {kind === 'expense' && (
                <>
                  <div>
                    <label htmlFor={`${uid}-type`} className={LABEL}>
                      Category
                    </label>
                    {categoryLocked ? (
                      <>
                        <input
                          type="hidden"
                          name="expenseTypeId"
                          value={start.expenseTypeId ?? ''}
                        />
                        <p className="text-sm">
                          {showEditValue('expenseTypeId', start.expenseTypeId ?? null, options)}
                        </p>
                        <p className="mt-0.5 text-xs text-zinc-500">
                          Inventory purchase: the category, item and quantity can't change because
                          stock was already added.
                        </p>
                      </>
                    ) : (
                      <select
                        id={`${uid}-type`}
                        name="expenseTypeId"
                        defaultValue={start.expenseTypeId ?? ''}
                        required
                        className={INPUT}
                      >
                        {(options?.expenseTypes ?? []).map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                  <fieldset>
                    <legend className={LABEL}>Payment method</legend>
                    <PaymentModeChips
                      name="paymentModeId"
                      modes={options?.paymentModes ?? []}
                      defaultValue={start.paymentModeId ?? null}
                      noneLabel="Not specified"
                      size="sm"
                    />
                  </fieldset>
                  <div>
                    <label htmlFor={`${uid}-description`} className={LABEL}>
                      Description <span className="text-zinc-400">(optional)</span>
                    </label>
                    <textarea
                      id={`${uid}-description`}
                      name="description"
                      rows={2}
                      maxLength={2000}
                      defaultValue={start.description ?? ''}
                      className={INPUT}
                    />
                  </div>
                </>
              )}

              {kind === 'cash_income' && (
                <div>
                  <label htmlFor={`${uid}-source`} className={LABEL}>
                    Source
                  </label>
                  <input
                    id={`${uid}-source`}
                    name="source"
                    type="text"
                    maxLength={500}
                    defaultValue={start.source ?? ''}
                    required
                    className={INPUT}
                  />
                </div>
              )}

              {kind === 'cash_withdrawal' && (
                <div>
                  <label htmlFor={`${uid}-reason`} className={LABEL}>
                    Withdrawal reason
                  </label>
                  <input
                    id={`${uid}-reason`}
                    name="reason"
                    type="text"
                    maxLength={500}
                    defaultValue={start.reason ?? ''}
                    required
                    className={INPUT}
                  />
                </div>
              )}

              {kind !== 'expense' && (
                <div>
                  <label htmlFor={`${uid}-notes`} className={LABEL}>
                    Notes <span className="text-zinc-400">(optional)</span>
                  </label>
                  <textarea
                    id={`${uid}-notes`}
                    name="notes"
                    rows={2}
                    maxLength={1000}
                    defaultValue={start.notes ?? ''}
                    className={INPUT}
                  />
                </div>
              )}
            </div>

            {step === 'review' && (
              <>
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-zinc-200 text-left text-zinc-500 dark:border-zinc-800">
                      <th className="pb-1.5 pr-3 font-medium">Field</th>
                      <th className="pb-1.5 pr-3 font-medium">Original value</th>
                      <th className="pb-1.5 font-medium">Proposed value</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                    {changes.map((c) => (
                      <tr key={c.field} className="align-top">
                        <td className="py-1.5 pr-3 text-zinc-500">
                          {CASH_EDIT_FIELD_LABELS[c.field] ?? c.field}
                        </td>
                        <td className="py-1.5 pr-3 text-zinc-600 line-through decoration-zinc-400 dark:text-zinc-400">
                          {showEditValue(c.field, c.from, options)}
                        </td>
                        <td className="py-1.5 font-semibold">
                          {showEditValue(c.field, c.to, options)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div>
                  <label htmlFor={`${uid}-why`} className={LABEL}>
                    Reason for Change
                  </label>
                  <textarea
                    id={`${uid}-why`}
                    name="changeReason"
                    rows={2}
                    minLength={3}
                    maxLength={500}
                    required
                    placeholder="e.g. Receipt shows ₱450, not ₱540"
                    className={INPUT}
                  />
                </div>
              </>
            )}

            {deleting && (
              <div>
                <label htmlFor={`${uid}-note`} className={LABEL}>
                  Note for deletion
                </label>
                <textarea
                  id={`${uid}-note`}
                  name="note"
                  rows={3}
                  minLength={3}
                  maxLength={500}
                  required
                  placeholder="e.g. Duplicate: the same salary was saved twice"
                  className={INPUT}
                />
              </div>
            )}

            {error && (
              <p role="alert" className="text-xs text-red-500">
                {error}
              </p>
            )}
          </div>

          <footer className="flex justify-end gap-2 border-t border-zinc-200 px-5 py-4 dark:border-zinc-800">
            {editing && canDelete && (
              <button
                type="button"
                onClick={() => {
                  // Drop any half-made edit: hidden fields still validate on submit.
                  formRef.current?.reset();
                  dirty.current = false;
                  setError(null);
                  setStep('delete');
                }}
                className="mr-auto rounded-md px-3 py-2 text-sm font-medium text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/30"
              >
                Delete expense
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setError(null);
                if (editing) close();
                else setStep('edit');
              }}
              className="rounded-md px-3 py-2 text-sm text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-900"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className={
                deleting
                  ? 'rounded-md bg-red-600 px-4 py-2 text-sm font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50'
                  : 'rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white transition-opacity hover:opacity-80 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900'
              }
            >
              {deleting
                ? busy
                  ? 'Deleting…'
                  : 'Delete expense'
                : editing
                  ? 'Save changes'
                  : busy
                    ? direct
                      ? 'Saving…'
                      : 'Sending…'
                    : direct
                      ? 'Save'
                      : 'Submit for Approval'}
            </button>
          </footer>
        </form>
      </dialog>
    </>
  );
}
