import { auth } from '@/auth';
import { requireModule } from '@/lib/permissions';
import { AuditClient } from './_components/AuditClient';

export const metadata = { title: 'Audit' };

export default async function AuditPage() {
  await requireModule('cashflow');
  const session = await auth();

  return <AuditClient isAdmin={session?.user?.role === 'admin'} />;
}
