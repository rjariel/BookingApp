import { redirect } from 'next/navigation';

// Cash Flow is part of Finance now. Kept so bookmarks and old links still work.
export default function CashFlowRedirect() {
  redirect('/admin/finances?tab=transactions');
}
