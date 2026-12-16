import { and, asc, eq } from 'drizzle-orm';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { db } from '@/db';
import { expenses, expenseTypes, inventoryItems, paymentModes } from '@/db/schema';
import { requireAdminPage } from '@/lib/permissions';
import ExpenseEditForm from '../../_components/ExpenseEditForm';
import { updateExpense } from '../../actions';

export const metadata = { title: 'Edit Expense' };

export default async function EditExpensePage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdminPage();
  const { id } = await params;

  const [[row], types, modes] = await Promise.all([
    db
      .select({
        id: expenses.id,
        expenseTypeId: expenses.expenseTypeId,
        typeName: expenseTypes.name,
        amount: expenses.amount,
        paymentModeId: expenses.paymentModeId,
        spentOn: expenses.spentOn,
        description: expenses.description,
        isInventoryPurchase: expenseTypes.isInventoryPurchase,
        itemName: inventoryItems.name,
        qty: expenses.qty,
      })
      .from(expenses)
      .leftJoin(expenseTypes, eq(expenses.expenseTypeId, expenseTypes.id))
      .leftJoin(inventoryItems, eq(expenses.inventoryItemId, inventoryItems.id))
      .where(eq(expenses.id, id))
      .limit(1),
    db
      .select({ id: expenseTypes.id, name: expenseTypes.name })
      .from(expenseTypes)
      .where(and(eq(expenseTypes.active, true), eq(expenseTypes.isInventoryPurchase, false)))
      .orderBy(asc(expenseTypes.name)),
    db
      .select({ id: paymentModes.id, name: paymentModes.name })
      .from(paymentModes)
      .where(eq(paymentModes.active, true))
      .orderBy(asc(paymentModes.name)),
  ]);

  if (!row) notFound();

  return (
    <div className="px-4 py-8">
      <div className="mb-6 flex items-center gap-2 text-sm text-zinc-500">
        <Link href="/admin/expenses" className="hover:text-zinc-700 dark:hover:text-zinc-300">
          Expenses
        </Link>
        <span>/</span>
        <Link
          href={`/admin/expenses/${id}`}
          className="font-mono hover:text-zinc-700 dark:hover:text-zinc-300"
        >
          {id.slice(0, 8)}
        </Link>
        <span>/</span>
        <span className="text-zinc-900 dark:text-zinc-100">Edit</span>
      </div>
      <h1 className="mb-6 text-xl font-semibold text-zinc-900 dark:text-zinc-100">Edit expense</h1>
      <ExpenseEditForm
        expense={{ ...row, isInventoryPurchase: row.isInventoryPurchase ?? false }}
        expenseTypes={types}
        paymentModes={modes}
        action={updateExpense}
      />
    </div>
  );
}
