import Link from 'next/link';
import DateField from '@/components/DateField';
import type { Option } from '@/lib/cash-edits';
import EditEntryDialog from '../../cashflow/_components/EditEntryDialog';
import {
  loadTransactions,
  TX_EDIT_KIND,
  TX_STATUS_LABELS,
  TX_TYPE_LABELS,
  TX_TYPES,
  type Tx,
  type TxFilters,
  type TxStatus,
  type Viewer,
} from '../_lib/transactions';

const fmt = (n: number) =>
  `${n < 0 ? '−' : ''}₱${Math.abs(n).toLocaleString('en-PH', { minimumFractionDigits: 2 })}`;

const TYPE_TONE: Record<Tx['type'], string> = {
  income: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300',
  cash_in: 'bg-teal-50 text-teal-700 dark:bg-teal-950/40 dark:text-teal-300',
  eod: 'bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300',
  expense: 'bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300',
  withdrawal: 'bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300',
};

const STATUS_TONE: Record<TxStatus, string> = {
  active: 'text-zinc-500',
  pending: 'bg-amber-50 text-amber-700 dark:bg-amber-950/30 dark:text-amber-400',
  rejected: 'bg-red-50 text-red-600 dark:bg-red-950/30 dark:text-red-400',
};

const amountTone = (t: Tx) =>
  t.type === 'eod'
    ? 'text-zinc-800 dark:text-zinc-200'
    : t.amount < 0
      ? t.type === 'expense'
        ? 'text-red-600 dark:text-red-400'
        : 'text-zinc-700 dark:text-zinc-300'
      : 'text-emerald-600 dark:text-emerald-400';

const INPUT =
  'rounded-md border border-zinc-200 bg-white px-2 py-1.5 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100';

export default async function Transactions({
  filters,
  viewer,
  today,
  expenseTypes,
  paymentModes,
}: {
  filters: TxFilters;
  viewer: Viewer;
  today: string;
  /** All categories (for names and the filter); `selectable` ones can be picked in an edit. */
  expenseTypes: (Option & { selectable: boolean })[];
  paymentModes: Option[];
}) {
  const { rows, total, pageCount } = await loadTransactions(filters, viewer);
  const page = Math.min(Math.max(1, filters.page), pageCount);

  const visibleTypes = TX_TYPES.filter((t) =>
    t === 'income' ? viewer.isAdmin : t === 'expense' ? viewer.canExpenses : viewer.canCash,
  );
  const selectable = expenseTypes.filter((t) => t.selectable);
  const pageHref = (n: number) => {
    const p = new URLSearchParams({ tab: 'transactions', from: filters.from, to: filters.to });
    if (filters.type) p.set('type', filters.type);
    if (filters.category) p.set('category', filters.category);
    if (filters.method) p.set('method', filters.method);
    if (filters.status) p.set('status', filters.status);
    if (filters.q) p.set('q', filters.q);
    p.set('page', String(n));
    return `/admin/finances?${p}`;
  };

  return (
    <section className="space-y-4">
      {/* Filters: a plain GET form, so every view is a shareable URL. */}
      <form
        method="get"
        className="flex flex-wrap items-end gap-2 rounded-lg border border-zinc-200 p-3 text-xs dark:border-zinc-800"
      >
        <input type="hidden" name="tab" value="transactions" />
        <label className="flex flex-col gap-0.5 text-zinc-500">
          Type
          <select name="type" defaultValue={filters.type ?? ''} className={INPUT}>
            <option value="">All types</option>
            {visibleTypes.map((t) => (
              <option key={t} value={t}>
                {TX_TYPE_LABELS[t]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-0.5 text-zinc-500">
          From
          <DateField name="from" defaultValue={filters.from} className={INPUT} />
        </label>
        <label className="flex flex-col gap-0.5 text-zinc-500">
          To
          <DateField name="to" defaultValue={filters.to} className={INPUT} />
        </label>
        <label className="flex flex-col gap-0.5 text-zinc-500">
          Category
          <select name="category" defaultValue={filters.category ?? ''} className={INPUT}>
            <option value="">All categories</option>
            {viewer.isAdmin && (
              <optgroup label="Income">
                <option value="package">Package</option>
                <option value="addons">Add-ons</option>
              </optgroup>
            )}
            {viewer.canExpenses && (
              <optgroup label="Expenses">
                {expenseTypes.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </label>
        <label className="flex flex-col gap-0.5 text-zinc-500">
          Payment method
          <select name="method" defaultValue={filters.method ?? ''} className={INPUT}>
            <option value="">All methods</option>
            <option value="cash">Cash (EOD, cash in, withdrawals)</option>
            {paymentModes.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-0.5 text-zinc-500">
          Status
          <select name="status" defaultValue={filters.status ?? ''} className={INPUT}>
            <option value="">Any status</option>
            {(Object.keys(TX_STATUS_LABELS) as TxStatus[]).map((s) => (
              <option key={s} value={s}>
                {TX_STATUS_LABELS[s]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex min-w-[10rem] flex-1 flex-col gap-0.5 text-zinc-500">
          Search
          <input
            type="search"
            name="q"
            defaultValue={filters.q}
            placeholder="Client, description, staff…"
            className={INPUT}
          />
        </label>
        <button
          type="submit"
          className="rounded-md bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white hover:opacity-80 dark:bg-zinc-100 dark:text-zinc-900"
        >
          Filter
        </button>
        <Link
          href="/admin/finances?tab=transactions"
          className="px-1 py-1.5 text-sm text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"
        >
          Reset
        </Link>
      </form>

      <p className="text-xs text-zinc-500">
        {total} record{total === 1 ? '' : 's'} · {filters.from} to {filters.to}
        {!viewer.isAdmin && ' · only what you recorded'}
      </p>

      {rows.length === 0 ? (
        <div className="rounded-lg border border-dashed border-zinc-200 py-10 text-center dark:border-zinc-700">
          <p className="text-sm text-zinc-400">No transactions match these filters.</p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-zinc-200 text-left text-xs text-zinc-500 dark:border-zinc-800">
                <th className="pb-2 pr-3 font-medium">Date</th>
                <th className="pb-2 pr-3 font-medium">Type</th>
                <th className="pb-2 pr-3 font-medium">Description</th>
                <th className="pb-2 pr-3 font-medium">Category</th>
                <th className="pb-2 pr-3 text-right font-medium">Amount</th>
                <th className="pb-2 pr-3 font-medium">Method</th>
                <th className="pb-2 pr-3 font-medium">Created by</th>
                <th className="pb-2 pr-3 font-medium">Status</th>
                <th className="pb-2 font-medium">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {rows.map((t) => {
                const kind = TX_EDIT_KIND[t.type];
                const canEdit =
                  kind !== null && t.values !== null && (viewer.isAdmin || t.ownerId === viewer.id);
                // The current category stays pickable even if it's inactive now.
                const typeOptions =
                  t.type === 'expense' && !selectable.some((o) => o.id === t.categoryKey)
                    ? [...selectable, { id: t.categoryKey ?? '', name: t.categoryName ?? '—' }]
                    : selectable;
                return (
                  <tr key={`${t.type}:${t.id}`} className="align-top">
                    <td className="whitespace-nowrap py-2.5 pr-3 text-zinc-500">{t.date}</td>
                    <td className="py-2.5 pr-3">
                      <span
                        className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${TYPE_TONE[t.type]}`}
                      >
                        {TX_TYPE_LABELS[t.type]}
                      </span>
                    </td>
                    <td className="max-w-[260px] py-2.5 pr-3 text-zinc-800 dark:text-zinc-200">
                      <span className="line-clamp-2">{t.description}</span>
                    </td>
                    <td className="py-2.5 pr-3 text-zinc-500">{t.categoryName ?? '—'}</td>
                    <td
                      className={`whitespace-nowrap py-2.5 pr-3 text-right font-medium tabular-nums ${amountTone(t)}`}
                    >
                      {fmt(t.amount)}
                    </td>
                    <td className="py-2.5 pr-3 text-zinc-500">{t.methodName ?? '—'}</td>
                    <td className="py-2.5 pr-3 text-zinc-500">{t.createdBy ?? '—'}</td>
                    <td className="py-2.5 pr-3">
                      <span
                        className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_TONE[t.status]}`}
                        title={t.statusNote ?? undefined}
                      >
                        {TX_STATUS_LABELS[t.status]}
                      </span>
                    </td>
                    <td className="whitespace-nowrap py-2.5 text-right">
                      <span className="inline-flex items-center justify-end gap-3">
                        {t.href && (
                          <Link
                            href={t.href}
                            className="text-xs text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"
                          >
                            {t.type === 'income' ? 'Open booking' : 'View'}
                          </Link>
                        )}
                        {canEdit && kind && t.values && (
                          <EditEntryDialog
                            kind={kind}
                            id={t.id}
                            values={t.values}
                            pending={t.myPending}
                            maxDate={today}
                            options={{ expenseTypes: typeOptions, paymentModes }}
                            categoryLocked={t.categoryLocked}
                            direct={viewer.isAdmin}
                          />
                        )}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {pageCount > 1 && (
        <nav aria-label="Pages" className="flex items-center justify-between text-sm">
          {page > 1 ? (
            <Link href={pageHref(page - 1)} className="text-blue-600 dark:text-blue-400">
              ← Newer
            </Link>
          ) : (
            <span />
          )}
          <span className="text-xs text-zinc-500">
            Page {page} of {pageCount}
          </span>
          {page < pageCount ? (
            <Link href={pageHref(page + 1)} className="text-blue-600 dark:text-blue-400">
              Older →
            </Link>
          ) : (
            <span />
          )}
        </nav>
      )}
    </section>
  );
}
