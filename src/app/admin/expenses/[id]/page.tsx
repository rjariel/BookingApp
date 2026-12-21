import { and, asc, desc, eq } from 'drizzle-orm';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { auth } from '@/auth';
import { db } from '@/db';
import {
  cashEditRequests,
  expenses,
  expenseTypes,
  inventoryItems,
  paymentModes,
  users,
} from '@/db/schema';
import { normalizeAmount } from '@/lib/cash-edits';
import { requireModule } from '@/lib/permissions';
import { fmtPhDateTime, phDateStr } from '@/lib/timezone';
import EditEntryDialog from '../../cashflow/_components/EditEntryDialog';
import DeleteExpenseDrawer from '../_components/DeleteExpenseDrawer';

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return { title: `Expense ${id.slice(0, 8)}` };
}

const fmtMoney = (v: string) =>
  `₱${parseFloat(v).toLocaleString('en-PH', { minimumFractionDigits: 2 })}`;

export default async function ExpenseDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const viewerId = await requireModule('expenses');
  const isAdmin = (await auth())?.user?.role === 'admin';

  const { id } = await params;

  const [row] = await db
    .select({
      id: expenses.id,
      amount: expenses.amount,
      expenseTypeId: expenses.expenseTypeId,
      paymentModeId: expenses.paymentModeId,
      recordedBy: expenses.recordedBy,
      spentOn: expenses.spentOn,
      description: expenses.description,
      qty: expenses.qty,
      createdAt: expenses.createdAt,
      typeName: expenseTypes.name,
      isInventoryPurchase: expenseTypes.isInventoryPurchase,
      modeName: paymentModes.name,
      itemName: inventoryItems.name,
      recordedByName: users.name,
    })
    .from(expenses)
    .leftJoin(expenseTypes, eq(expenses.expenseTypeId, expenseTypes.id))
    .leftJoin(paymentModes, eq(expenses.paymentModeId, paymentModes.id))
    .leftJoin(inventoryItems, eq(expenses.inventoryItemId, inventoryItems.id))
    .leftJoin(users, eq(expenses.recordedBy, users.id))
    .where(eq(expenses.id, id))
    .limit(1);

  if (!row) notFound();

  const [types, modes, [latestRequest]] = await Promise.all([
    db
      .select({
        id: expenseTypes.id,
        name: expenseTypes.name,
        active: expenseTypes.active,
        isInventoryPurchase: expenseTypes.isInventoryPurchase,
      })
      .from(expenseTypes)
      .orderBy(asc(expenseTypes.name)),
    db
      .select({ id: paymentModes.id, name: paymentModes.name })
      .from(paymentModes)
      .where(eq(paymentModes.active, true))
      .orderBy(asc(paymentModes.name)),
    db
      .select({
        status: cashEditRequests.status,
        requestedBy: cashEditRequests.requestedBy,
        newValues: cashEditRequests.newValues,
        reviewNote: cashEditRequests.reviewNote,
      })
      .from(cashEditRequests)
      .where(and(eq(cashEditRequests.entityType, 'expense'), eq(cashEditRequests.entityId, id)))
      .orderBy(desc(cashEditRequests.createdAt))
      .limit(1),
  ]);

  // Admins edit directly; whoever logged it can ask for a change, an admin approves.
  const canEdit = isAdmin || row.recordedBy === viewerId;
  const pending = latestRequest?.status === 'pending';
  const typeOptions = types.filter(
    (t) => (t.active && !t.isInventoryPurchase) || t.id === row.expenseTypeId,
  );

  const fmt = fmtPhDateTime;

  return (
    <div className="px-4 py-8">
      <div className="mb-6 flex items-center gap-2 text-sm text-zinc-500">
        <Link
          href="/admin/finances?tab=transactions&type=expense"
          className="hover:text-zinc-700 dark:hover:text-zinc-300"
        >
          Finance
        </Link>
        <span>/</span>
        <span className="font-mono text-zinc-900 dark:text-zinc-100">{id.slice(0, 8)}</span>
      </div>

      <div className="mb-6 flex items-center justify-between gap-4">
        <h1 className="text-xl font-semibold text-zinc-900 dark:text-zinc-100">Expense detail</h1>
        <div className="flex items-center gap-4">
          {canEdit && (
            <EditEntryDialog
              direct={isAdmin}
              kind="expense"
              id={row.id}
              values={{
                date: row.spentOn,
                amount: normalizeAmount(row.amount),
                expenseTypeId: row.expenseTypeId,
                paymentModeId: row.paymentModeId,
                description: row.description,
              }}
              pending={
                pending && latestRequest?.requestedBy === viewerId ? latestRequest.newValues : null
              }
              maxDate={phDateStr()}
              options={{ expenseTypes: typeOptions, paymentModes: modes }}
              categoryLocked={row.isInventoryPurchase ?? false}
              triggerLabel="Edit"
            />
          )}
          {isAdmin && !row.isInventoryPurchase && (
            <DeleteExpenseDrawer
              id={row.id}
              summary={[
                row.typeName ?? 'Expense',
                fmtMoney(row.amount),
                row.modeName,
                row.spentOn,
                row.description,
              ]
                .filter(Boolean)
                .join(' · ')}
            />
          )}
        </div>
      </div>

      {pending && (
        <p className="mb-4 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-300">
          A change to this expense is waiting for approval. The saved values below still count.{' '}
          <Link href="/admin/finances?tab=approvals" className="underline">
            See Approvals
          </Link>
        </p>
      )}
      {latestRequest?.status === 'rejected' && (
        <p className="mb-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">
          The last requested change was rejected
          {latestRequest.reviewNote ? `: ${latestRequest.reviewNote}` : '.'}
        </p>
      )}

      <div className="divide-y divide-zinc-100 rounded-md border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-700">
        <Row label="Type" value={row.typeName ?? '—'} />
        <Row label="Amount" value={fmtMoney(row.amount)} tone="text-red-600 dark:text-red-400" />
        <Row label="Date" value={row.spentOn} />
        <Row label="Payment method" value={row.modeName ?? '—'} />
        <Row label="Description" value={row.description ?? '—'} />
        {row.isInventoryPurchase && (
          <>
            <Row label="Inventory item" value={row.itemName ?? '—'} />
            <Row label="Qty restocked" value={String(row.qty ?? '—')} />
          </>
        )}
        <Row label="Recorded by" value={row.recordedByName ?? '—'} />
        <Row label="Recorded at" value={fmt.format(row.createdAt)} />
      </div>
    </div>
  );
}

function Row({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="flex items-start justify-between px-4 py-3">
      <span className="text-sm text-zinc-500">{label}</span>
      <span
        className={`text-sm font-medium text-right max-w-[60%] ${tone ?? 'text-zinc-800 dark:text-zinc-200'}`}
      >
        {value}
      </span>
    </div>
  );
}
