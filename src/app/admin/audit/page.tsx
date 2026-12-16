import { requireAdminPage } from '@/lib/permissions';
import { AuditClient } from './_components/AuditClient';

export const metadata = { title: 'Audit' };

export default async function AuditPage() {
  // Admin-only: staff count the drawer blind, and the Audit page's per-day
  // figures would let them work out expected cash. Staff file EOD and submit
  // Daily Closing from Finance.
  await requireAdminPage();

  return <AuditClient isAdmin />;
}
