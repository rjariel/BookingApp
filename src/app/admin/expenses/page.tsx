import { redirect } from 'next/navigation';

// Expenses are part of Finance now: open Transactions filtered to expenses.
export default function ExpensesRedirect() {
  redirect('/admin/finances?tab=transactions&type=expense');
}
