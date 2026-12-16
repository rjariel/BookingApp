import { redirect } from 'next/navigation';

// "Log expense" lives in Finance's Add Transaction pop-up now; open it on Expenses.
export default function NewExpenseRedirect() {
  redirect('/admin/finances?tab=transactions&type=expense&add=expense');
}
