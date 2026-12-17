import { auth } from '@/auth';
import { requireModule } from '@/lib/permissions';
import { AuditClient } from './_components/AuditClient';

export const metadata = { title: 'Audit' };

export default async function AuditPage() {
  // Staff see the Audit page only when their role has the Audit module. They
  // still count the drawer blind: expected cash and variance are stripped
  // server-side (getMonthlyAuditCalendar / getAuditMonthSummaries).
  await requireModule('audit');
  const session = await auth();

  return <AuditClient isAdmin={session?.user?.role === 'admin'} />;
}
