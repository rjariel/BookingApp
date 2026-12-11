import { and, desc, eq, ne, notInArray } from 'drizzle-orm';
import Link from 'next/link';
import { Suspense } from 'react';
import { auth } from '@/auth';
import { db } from '@/db';
import { activityLog, dailyDuty, users } from '@/db/schema';
import { hasModule, requireModule } from '@/lib/permissions';
import { PH_TIMEZONE, phDateStr, validDateParam } from '@/lib/timezone';
import ActivityLogTable from './_components/ActivityLogTable';
import AdvanceBookings from './_components/AdvanceBookings';
import AvailableSlots from './_components/AvailableSlots';
import DateFilter from './_components/DateFilter';
import LowStockList from './_components/LowStockList';
import OnDutyToday from './_components/OnDutyToday';
import ReceiptsToVerify from './_components/ReceiptsToVerify';
import SnapshotBar from './_components/SnapshotBar';
import TodaysBookings from './_components/TodaysBookings';
import WaitingForApproval from './_components/WaitingForApproval';

// Signed out, /admin shows the staff login (rendered by the admin layout).
export async function generateMetadata() {
  const session = await auth();
  return { title: session?.user ? 'Dashboard' : 'Staff sign-in · The Studio' };
}

async function getAllStaff() {
  return db
    .select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .where(and(eq(users.active, true), ne(users.role, 'client')))
    .orderBy(users.name);
}

async function getTodaysDuty(today: string) {
  return db
    .select({
      userId: dailyDuty.userId,
      name: users.name,
    })
    .from(dailyDuty)
    .innerJoin(users, eq(dailyDuty.userId, users.id))
    .where(eq(dailyDuty.date, today))
    .orderBy(dailyDuty.createdAt);
}

async function getActivityLog() {
  const rows = await db
    .select({
      id: activityLog.id,
      createdAt: activityLog.createdAt,
      actorName: users.name,
      action: activityLog.action,
      entityType: activityLog.entityType,
      entityId: activityLog.entityId,
      summary: activityLog.summary,
    })
    .from(activityLog)
    .leftJoin(users, eq(activityLog.actorId, users.id))
    // Sign-in records exist for the brute-force guard, not for this feed.
    .where(notInArray(activityLog.action, ['login', 'login_failed']))
    .orderBy(desc(activityLog.createdAt))
    .limit(200);

  return rows.map((r) => ({
    ...r,
    summary: r.summary as Record<string, unknown> | null,
  }));
}

function Skeleton({ className }: { className?: string }) {
  return (
    <div
      className={`animate-pulse rounded-lg bg-zinc-100 dark:bg-zinc-800 ${className ?? 'h-24'}`}
    />
  );
}

type Props = {
  searchParams: Promise<{ date?: string }>;
};

export default async function AdminDashboard({ searchParams }: Props) {
  // Layouts and pages render in parallel: when signed out the layout shows the
  // login instead of this page, so render nothing (and don't redirect to /admin).
  const session = await auth();
  if (!session?.user) return null;
  await requireModule('dashboard');
  const isAdmin = session?.user?.role === 'admin';
  const today = phDateStr();
  const { date: dateParam } = await searchParams;
  const selectedDate = validDateParam(dateParam) ?? today;
  const isToday = selectedDate === today;
  const canEditDuty = await hasModule('duty');

  const [activityRows, allStaff, dutyRoster] = await Promise.all([
    isAdmin ? getActivityLog() : [],
    getAllStaff(),
    getTodaysDuty(today),
  ]);

  return (
    <div className="space-y-8 px-4 py-8" suppressHydrationWarning>
      {/* Header: title, date and on-duty on the left; date filter + New Booking on the right */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold text-zinc-900 dark:text-zinc-100">Dashboard</h1>
            <p className="mt-0.5 text-sm text-zinc-500">
              {new Intl.DateTimeFormat('en-PH', {
                timeZone: PH_TIMEZONE,
                weekday: 'long',
                month: 'long',
                day: 'numeric',
                year: 'numeric',
              }).format(new Date())}
            </p>
            <OnDutyToday
              today={today}
              allStaff={allStaff}
              currentDuty={dutyRoster.map((d) => ({
                userId: d.userId,
                name: d.name ?? 'Unknown',
              }))}
              canEdit={canEditDuty}
            />
          </div>

          <div className="flex items-center gap-2">
            {!isToday && (
              <Link
                href="/admin"
                className="text-xs text-blue-600 underline-offset-2 hover:underline dark:text-blue-400"
              >
                Today
              </Link>
            )}
            <DateFilter date={selectedDate} />
            <a
              href="/admin/bookings/new"
              className="inline-flex items-center rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 dark:bg-blue-700 dark:hover:bg-blue-600"
            >
              + New Booking
            </a>
          </div>
        </div>

        {/* Open slots: one slim strip */}
        <Suspense fallback={<Skeleton className="h-10" />}>
          <AvailableSlots />
        </Suspense>
        <Suspense fallback={null}>
          <ReceiptsToVerify />
        </Suspense>
      </div>

      {/* Left column, two sections: pending bookings (staff check the payment, then
          Confirm or Cancel), then bookings for the selected date. The snapshot cards
          sit beside them on wide screens. */}
      <div className="grid gap-8 lg:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-8 lg:col-span-2">
          <Suspense fallback={null}>
            <WaitingForApproval />
          </Suspense>
          <Suspense fallback={<Skeleton className="h-48" />}>
            <TodaysBookings date={selectedDate} />
          </Suspense>
        </div>
        {/* Phones/tablets: the Today card comes first so the day's numbers are visible
            without scrolling. lg: right column, lg:pt-8 lines it up with the first list. */}
        <aside className="order-first lg:order-none lg:pt-8">
          <Suspense fallback={<Skeleton className="h-20" />}>
            <SnapshotBar isAdmin={isAdmin} />
          </Suspense>
        </aside>
      </div>

      {/* Two-column grid: advance bookings + stock */}
      <div className="grid gap-8 lg:grid-cols-2">
        <Suspense fallback={<Skeleton className="h-48" />}>
          <AdvanceBookings />
        </Suspense>

        <Suspense fallback={<Skeleton className="h-28" />}>
          <LowStockList />
        </Suspense>
      </div>

      {/* Activity log — admin only */}
      {isAdmin && (
        <Suspense fallback={<Skeleton className="h-64" />}>
          <ActivityLogTable rows={activityRows} />
        </Suspense>
      )}
    </div>
  );
}
