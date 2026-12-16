import { redirect } from 'next/navigation';

// Expense changes go through Finance approvals now: the expense page has the
// "Request a change" dialog. Kept so old links still land somewhere useful.
export default async function EditExpenseRedirect({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  redirect(`/admin/expenses/${id}`);
}
