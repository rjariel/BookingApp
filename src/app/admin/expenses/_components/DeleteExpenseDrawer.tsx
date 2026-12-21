'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useId, useRef, useState, useTransition } from 'react';
import { deleteExpense } from '@/app/admin/cashflow/edit-actions';
import { canLeave, DrawerHeader, SIDE_DRAWER } from '@/components/side-drawer';

const LABEL = 'mb-1 block text-xs font-medium text-zinc-600 dark:text-zinc-400';

/**
 * Admin: delete an expense that should never have been saved (e.g. entered
 * twice). A note is required; the deleted entry and the note stay in the
 * activity log. Opens as a side drawer, like every other form popup.
 */
export default function DeleteExpenseDrawer({
  id,
  summary,
}: {
  id: string;
  /** What is being deleted, e.g. "Salary · ₱1,020.00 · Cash · 2026-12-19 · + ice". */
  summary: string;
}) {
  const uid = useId();
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const dirty = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, startTransition] = useTransition();

  const open = () => {
    setError(null);
    formRef.current?.reset();
    dirty.current = false;
    dialogRef.current?.showModal();
  };
  const mayClose = () => !busy && canLeave(dirty.current, dialogRef.current);
  const close = () => {
    if (mayClose()) dialogRef.current?.close();
  };

  // onSubmit, not `action`: an action form resets after every submit, which
  // would wipe the note whenever the server refuses.
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    setError(null);
    startTransition(async () => {
      const res = await deleteExpense(formData);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      dirty.current = false;
      dialogRef.current?.close();
      router.replace('/admin/finances?tab=transactions&type=expense');
    });
  };

  return (
    <>
      <button
        type="button"
        onClick={open}
        className="text-xs font-medium text-red-600 hover:underline dark:text-red-400"
      >
        Delete
      </button>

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
          <input type="hidden" name="id" value={id} />
          <DrawerHeader titleId={`${uid}-title`} title="Delete expense" onClose={close} />

          <div className="flex-1 space-y-4 overflow-y-auto overscroll-contain p-5">
            <div className="rounded-md border border-zinc-200 px-3 py-2 text-sm dark:border-zinc-800">
              {summary}
            </div>
            <p className="text-xs text-zinc-500">
              The expense is removed from Finance, Audit and Reports right away, and waiting Daily
              Closings are checked again. The entry and your note stay in the activity log.
            </p>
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
                placeholder="e.g. Duplicate: the same salary was saved twice at 9:02 PM"
                className="w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 placeholder-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:ring-zinc-400"
              />
            </div>
            {error && (
              <p role="alert" className="text-xs text-red-500">
                {error}
              </p>
            )}
          </div>

          <footer className="flex justify-end gap-2 border-t border-zinc-200 px-5 py-4 dark:border-zinc-800">
            <button
              type="button"
              onClick={close}
              className="rounded-md px-3 py-2 text-sm text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-900"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="rounded-md bg-red-600 px-4 py-2 text-sm font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {busy ? 'Deleting…' : 'Delete expense'}
            </button>
          </footer>
        </form>
      </dialog>
    </>
  );
}
