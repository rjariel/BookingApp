import { and, asc, count, gte, lte } from 'drizzle-orm';
import Link from 'next/link';
import { db } from '@/db';
import { expenses, expenseTypes } from '@/db/schema';
import ToggleActiveButton from '../../settings/expense-types/_components/ToggleActiveButton';
import ToggleInventoryButton from '../../settings/expense-types/_components/ToggleInventoryButton';

/**
 * Finance → Categories. Expense categories are the managed list (the same
 * rows as Settings → Expense Types; add/edit pages are shared). Income is split
 * by booking bucket, and cash in / withdrawals carry free text, so neither has
 * a list to manage here.
 */
export default async function Categories({
  canManage,
  from,
  to,
}: {
  canManage: boolean;
  from: string;
  to: string;
}) {
  const [types, usage] = await Promise.all([
    db.select().from(expenseTypes).orderBy(asc(expenseTypes.name)),
    db
      .select({ typeId: expenses.expenseTypeId, n: count() })
      .from(expenses)
      .where(and(gte(expenses.spentOn, from), lte(expenses.spentOn, to)))
      .groupBy(expenses.expenseTypeId),
  ]);
  const used = new Map(usage.map((u) => [u.typeId, u.n]));

  return (
    <div className="space-y-10">
      <section>
        <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-zinc-800 dark:text-zinc-200">
              Expense categories
            </h2>
            <p className="mt-0.5 text-xs text-zinc-500">
              Inventory categories restock the chosen item when an expense is logged. Disabled
              categories stay on old expenses but can't be picked for new ones.
            </p>
          </div>
          {canManage && (
            <Link
              href="/admin/settings/expense-types/new"
              className="rounded-md bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white hover:opacity-80 dark:bg-zinc-100 dark:text-zinc-900"
            >
              Add category
            </Link>
          )}
        </div>
        {types.length === 0 ? (
          <p className="text-sm text-zinc-400">No expense categories yet.</p>
        ) : (
          <div className="divide-y divide-zinc-100 rounded-md border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-700">
            {types.map((t) => (
              <div
                key={t.id}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"
              >
                <div className="flex items-center gap-3">
                  <span
                    className={`text-sm font-medium ${t.active ? 'text-zinc-900 dark:text-zinc-100' : 'text-zinc-400'}`}
                  >
                    {t.name}
                  </span>
                  {!t.active && (
                    <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-xs text-zinc-400 dark:bg-zinc-800">
                      disabled
                    </span>
                  )}
                  <Link
                    href={`/admin/finances?tab=transactions&type=expense&category=${t.id}&from=${from}&to=${to}`}
                    className="text-xs text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"
                  >
                    {used.get(t.id) ?? 0} this period
                  </Link>
                </div>
                {canManage && (
                  <div className="flex items-center gap-2">
                    <ToggleInventoryButton id={t.id} isInventoryPurchase={t.isInventoryPurchase} />
                    <Link
                      href={`/admin/settings/expense-types/${t.id}`}
                      className="rounded-md px-2.5 py-1 text-xs text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                    >
                      Edit
                    </Link>
                    <ToggleActiveButton id={t.id} active={t.active} />
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="grid gap-4 sm:grid-cols-3">
        {[
          {
            title: 'Income',
            body: 'Split by what was paid for: Package or Add-ons. Set on the booking, not here.',
          },
          {
            title: 'Cash in',
            body: 'The source is the booking the cash came from (or free text). No list to manage.',
          },
          {
            title: 'Withdrawals',
            body: 'Each one carries its own reason as free text. No list to manage.',
          },
        ].map((c) => (
          <div
            key={c.title}
            className="rounded-lg border border-zinc-200 p-4 text-xs text-zinc-500 dark:border-zinc-800"
          >
            <p className="mb-1 text-sm font-medium text-zinc-800 dark:text-zinc-200">{c.title}</p>
            {c.body}
          </div>
        ))}
      </section>
    </div>
  );
}
