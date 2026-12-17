import { and, asc, eq, ne } from 'drizzle-orm';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { db } from '@/db';
import { cashReports, expenseTypes, inventoryItems, paymentModes, users } from '@/db/schema';
import { getSessionWithModules } from '@/lib/permissions';
import { phDateStr, validDateParam } from '@/lib/timezone';
import { listIncomeSources } from '../cashflow/actions';
import AddTransactionDialog, { type AddType } from './_components/AddTransactionDialog';
import { financeRange } from './_lib/range';
import { TX_STATUS_LABELS, TX_TYPES, type TxStatus, type TxType } from './_lib/transactions';
import Approvals, { countPending } from './_views/Approvals';
import Categories from './_views/Categories';
import DailyClosingTab from './_views/DailyClosingTab';
import FinanceOverview from './_views/Overview';
import Transactions from './_views/Transactions';
import { countClosingsToReview } from './closing-actions';

export const metadata = { title: 'Finance' };

const TABS = ['overview', 'transactions', 'categories', 'approvals', 'closing'] as const;
type Tab = (typeof TABS)[number];
const TAB_LABELS: Record<Tab, string> = {
  overview: 'Overview',
  transactions: 'Transactions',
  categories: 'Categories',
  approvals: 'Approvals',
  closing: 'Daily Closing',
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/**
 * Finance: Cash Flow and Expenses in one place. Overview, Transactions,
 * Categories, Approvals and Daily Closing are tabs in the URL (`?tab=`), so each is a link
 * that keeps its place on back/forward and only loads its own data.
 */
export default async function FinancePage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await getSessionWithModules();
  if (!ctx) redirect('/admin');
  const { user, modules } = ctx;
  const canCash = modules.has('cashflow');
  const canExpenses = modules.has('expenses');
  if (!canCash && !canExpenses) redirect('/admin/forbidden');
  const isAdmin = user.role === 'admin';
  const userId = user.id;
  if (!userId) redirect('/admin');

  const sp = await searchParams;
  const param = (key: string) => {
    const v = sp[key];
    return typeof v === 'string' && v !== '' ? v : undefined;
  };

  const available: Tab[] = TABS.filter((t) =>
    t === 'overview' || t === 'closing' ? canCash : t === 'categories' ? canExpenses : true,
  );
  const requested = param('tab') as Tab | undefined;
  const tab: Tab =
    requested && available.includes(requested) ? requested : (available[0] ?? 'transactions');
  const { from, to } = financeRange({ from: param('from'), to: param('to') });
  const today = phDateStr();
  const statusParam = param('status');

  const addTypes: AddType[] = [
    ...(isAdmin ? (['income'] as const) : []),
    ...(canCash ? (['eod'] as const) : []),
    ...(canExpenses ? (['expense'] as const) : []),
    ...(canCash ? (['cash_in', 'withdrawal'] as const) : []),
    // Only admins record staff advances (createCashAdvanceEntry checks it too).
    ...(canCash && isAdmin ? (['advance'] as const) : []),
  ];
  const showAdd = tab === 'overview' || tab === 'transactions';
  const needsLists = showAdd || tab === 'approvals';

  const [
    pendingCount,
    closingsToReview,
    allTypes,
    modes,
    items,
    incomeSources,
    eodRows,
    activeStaff,
  ] = await Promise.all([
    countPending(userId, isAdmin),
    canCash && isAdmin ? countClosingsToReview() : 0,
    needsLists
      ? db
          .select({
            id: expenseTypes.id,
            name: expenseTypes.name,
            active: expenseTypes.active,
            isInventoryPurchase: expenseTypes.isInventoryPurchase,
          })
          .from(expenseTypes)
          .orderBy(asc(expenseTypes.name))
      : [],
    needsLists
      ? db
          .select({ id: paymentModes.id, name: paymentModes.name, active: paymentModes.active })
          .from(paymentModes)
          .orderBy(asc(paymentModes.name))
      : [],
    showAdd && canExpenses
      ? db
          .select({ id: inventoryItems.id, name: inventoryItems.name })
          .from(inventoryItems)
          .where(eq(inventoryItems.active, true))
          .orderBy(asc(inventoryItems.name))
      : [],
    showAdd && canCash ? listIncomeSources(today) : [],
    showAdd && canCash
      ? db
          .select({
            staffId: cashReports.staffId,
            amount: cashReports.amountReported,
            editedBy: cashReports.editedBy,
          })
          .from(cashReports)
          .where(eq(cashReports.date, today))
      : [],
    showAdd && canCash && isAdmin
      ? db
          .select({ id: users.id, name: users.name, email: users.email })
          .from(users)
          .where(and(eq(users.active, true), ne(users.role, 'client')))
          .orderBy(asc(users.name))
      : [],
  ]);
  const activeModes = modes.filter((m) => m.active);
  const eodToday = {
    amount: eodRows.find((r) => r.staffId === userId)?.amount ?? null,
    locked: eodRows.some((r) => r.editedBy !== null),
  };

  const tabHref = (t: Tab) => {
    const p = new URLSearchParams({ tab: t });
    if (param('from')) p.set('from', from);
    if (param('to')) p.set('to', to);
    return `/admin/finances?${p}`;
  };

  return (
    <div className="space-y-4 px-4 py-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <h1 className="text-xl font-semibold text-zinc-900 dark:text-zinc-100">Finance</h1>
          <p className="text-sm text-zinc-500">
            {isAdmin
              ? 'Income, expenses, cash and approvals in one place.'
              : 'Your cash log, transactions and change requests.'}
          </p>
        </div>
        {showAdd && (
          <AddTransactionDialog
            types={addTypes}
            initialType={(param('add') as AddType | undefined) ?? null}
            today={today}
            incomeSources={incomeSources}
            eodToday={eodToday}
            expenseTypes={allTypes.filter((t) => t.active)}
            paymentModes={activeModes}
            inventoryItems={items}
            staffOptions={activeStaff}
          />
        )}
      </div>

      <nav
        aria-label="Finance sections"
        className="-mx-4 overflow-x-auto border-b border-zinc-200 px-4 dark:border-zinc-800"
      >
        <ul className="flex gap-1">
          {available.map((t) => {
            const active = t === tab;
            return (
              <li key={t}>
                <Link
                  href={tabHref(t)}
                  scroll={false}
                  aria-current={active ? 'page' : undefined}
                  className={`-mb-px flex items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium transition-colors ${
                    active
                      ? 'border-zinc-900 text-zinc-900 dark:border-zinc-100 dark:text-zinc-100'
                      : 'border-transparent text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200'
                  }`}
                >
                  {TAB_LABELS[t]}
                  {t === 'approvals' && pendingCount > 0 && (
                    <span className="rounded-full bg-red-600 px-1.5 text-[11px] font-semibold text-white">
                      {pendingCount}
                    </span>
                  )}
                  {t === 'closing' && closingsToReview > 0 && (
                    <span className="rounded-full bg-[#EA7A12] px-1.5 text-[11px] font-semibold text-white">
                      {closingsToReview}
                    </span>
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      {tab === 'overview' && (
        <FinanceOverview
          isAdmin={isAdmin}
          userId={userId}
          staffName={user.name ?? user.email ?? 'You'}
          from={from}
          to={to}
          activeStaff={activeStaff}
        />
      )}

      {tab === 'transactions' && (
        <Transactions
          filters={{
            type: TX_TYPES.includes(param('type') as TxType) ? (param('type') as TxType) : null,
            from,
            to,
            category: param('category') ?? null,
            method: param('method') ?? null,
            status:
              statusParam && statusParam in TX_STATUS_LABELS ? (statusParam as TxStatus) : null,
            q: param('q') ?? '',
            page: Number.parseInt(param('page') ?? '1', 10) || 1,
          }}
          viewer={{ id: userId, isAdmin, canCash, canExpenses }}
          today={today}
          expenseTypes={allTypes.map((t) => ({
            id: t.id,
            name: t.name,
            selectable: t.active && !t.isInventoryPurchase,
          }))}
          paymentModes={activeModes}
        />
      )}

      {tab === 'categories' && (
        <Categories canManage={modules.has('expense_types')} from={from} to={to} />
      )}

      {tab === 'closing' && (
        <DailyClosingTab
          date={(() => {
            const d = param('date');
            return d && validDateParam(d) !== null && d <= today ? d : today;
          })()}
          today={today}
          isAdmin={isAdmin}
          canAudit={modules.has('audit')}
        />
      )}

      {tab === 'approvals' && (
        <Approvals
          viewerId={userId}
          isAdmin={isAdmin}
          options={{ expenseTypes: allTypes, paymentModes: modes }}
        />
      )}
    </div>
  );
}
