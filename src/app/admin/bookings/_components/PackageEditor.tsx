'use client';

import { useActionState, useState } from 'react';
import { updateBookingPackage } from '../actions';

type Package = { id: string; name: string; price: string };

type Props = {
  bookingId: string;
  currentPackageId: string;
  /** Shown as the heading, with a pencil to change it when `canEdit`. */
  packageName: string;
  canEdit: boolean;
  packages: Package[];
};

export default function PackageEditor({
  bookingId,
  currentPackageId,
  packageName,
  canEdit,
  packages,
}: Props) {
  const [isEditing, setIsEditing] = useState(false);
  const [selectedPackageId, setSelectedPackageId] = useState(currentPackageId);

  type State = { ok: boolean; error?: string } | null;
  const [state, formAction, pending] = useActionState(
    async (_prev: State, _formData: FormData): Promise<State> => {
      if (selectedPackageId === currentPackageId) {
        setIsEditing(false);
        return { ok: true };
      }
      const result = await updateBookingPackage(bookingId, selectedPackageId);
      if (result.ok) {
        setIsEditing(false);
        return { ok: true };
      }
      return { ok: false, error: result.error };
    },
    null as State,
  );

  if (!isEditing) {
    return (
      <p className="flex items-center gap-2 text-lg font-semibold text-zinc-900 dark:text-zinc-100">
        {packageName}
        {canEdit && (
          <button
            type="button"
            onClick={() => setIsEditing(true)}
            aria-label="Change package"
            title="Change package"
            className="rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-blue-600 dark:hover:bg-zinc-800 dark:hover:text-blue-400"
          >
            <svg aria-hidden="true" viewBox="0 0 20 20" fill="currentColor" className="size-4">
              <path d="M13.586 3.586a2 2 0 1 1 2.828 2.828l-.793.793-2.828-2.828.793-.793ZM11.379 5.793 3 14.172V17h2.828l8.38-8.379-2.83-2.828Z" />
            </svg>
          </button>
        )}
      </p>
    );
  }

  return (
    <form action={formAction} className="flex flex-wrap items-center gap-2">
      {state && !state.ok && (
        <span className="text-xs text-red-600 dark:text-red-400">
          {state.error ?? 'Something went wrong.'}
        </span>
      )}

      <select
        value={selectedPackageId}
        onChange={(e) => setSelectedPackageId(e.target.value)}
        className="rounded-md border border-zinc-300 bg-white px-2 py-1 text-sm dark:border-zinc-600 dark:bg-zinc-900"
        disabled={pending}
      >
        {packages.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name} (₱{parseFloat(p.price).toFixed(2)})
          </option>
        ))}
      </select>

      <button
        type="submit"
        disabled={pending || selectedPackageId === currentPackageId}
        className="rounded-md bg-blue-600 px-2 py-1 text-xs font-medium text-white transition-opacity hover:opacity-80 disabled:opacity-50 dark:bg-blue-600"
      >
        {pending ? 'Saving…' : 'Save'}
      </button>

      <button
        type="button"
        onClick={() => {
          setIsEditing(false);
          setSelectedPackageId(currentPackageId);
        }}
        disabled={pending}
        className="rounded-md border border-zinc-300 px-2 py-1 text-xs font-medium hover:bg-zinc-100 dark:border-zinc-600 dark:hover:bg-zinc-900"
      >
        Cancel
      </button>
    </form>
  );
}
