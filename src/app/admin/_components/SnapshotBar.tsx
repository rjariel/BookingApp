import { and, count, eq, gt, gte, lt, sum } from 'drizzle-orm';
import { db } from '@/db';
import { bookings, expenses, paymentModes } from '@/db/schema';
import { phDateStr, phDayBounds } from '@/lib/timezone';

async function getSnapshot() {
  const { start, end } = phDayBounds();
  const todayStr = phDateStr();

  const [counts, revenueByMode, expenseTotal] = await Promise.all([
    db
      .select({ status: bookings.status, cnt: count() })
      .from(bookings)
      .where(and(gte(bookings.startsAt, start), lt(bookings.startsAt, end)))
      .groupBy(bookings.status),

    // Revenue = all money collected today (any status — confirmed, completed, no_show all count)
    db
      .select({
        modeName: paymentModes.name,
        total: sum(bookings.amountPaid),
      })
      .from(bookings)
      .leftJoin(paymentModes, eq(bookings.paymentModeId, paymentModes.id))
      .where(
        and(
          gte(bookings.startsAt, start),
          lt(bookings.startsAt, end),
          gt(bookings.amountPaid, '0'),
        ),
      )
      .groupBy(paymentModes.name),

    db
      .select({ total: sum(expenses.amount) })
      .from(expenses)
      .where(eq(expenses.spentOn, todayStr)),
  ]);

  const byStatus = Object.fromEntries(counts.map((r) => [r.status, r.cnt]));

  const totalRevenue = revenueByMode.reduce((acc, r) => acc + parseFloat(r.total ?? '0'), 0);

  const totalExpenses = parseFloat(expenseTotal[0]?.total ?? '0');

  return {
    total: counts.reduce((acc, r) => acc + r.cnt, 0),
    pending: byStatus.pending ?? 0,
    confirmed: byStatus.confirmed ?? 0,
    completed: byStatus.completed ?? 0,
    noShow: byStatus.no_show ?? 0,
    totalRevenue,
    totalExpenses,
    cashFlow: totalRevenue - totalExpenses,
    revenueByMode: revenueByMode
      .filter((r) => parseFloat(r.total ?? '0') > 0)
      .map((r) => ({ name: r.modeName ?? 'Unspecified', total: parseFloat(r.total ?? '0') }))
      .sort((a, b) => b.total - a.total),
  };
}

const fmt = (n: number) => `₱${n.toLocaleString('en-PH', { minimumFractionDigits: 2 })}`;

function Row({
  label,
  value,
  detail,
  strong,
  tone,
}: {
  label: string;
  value: string | number;
  detail?: string;
  strong?: boolean;
  tone?: 'positive' | 'negative';
}) {
  const toneCls =
    tone === 'negative'
      ? 'text-red-600 dark:text-red-400'
      : tone === 'positive'
        ? 'text-emerald-600 dark:text-emerald-400'
        : 'text-zinc-900 dark:text-zinc-100';
  return (
    <div className="flex items-baseline justify-between gap-4 py-2.5">
      <div className="min-w-0">
        <p
          className={`text-sm ${strong ? 'font-semibold text-zinc-900 dark:text-zinc-100' : 'text-zinc-600 dark:text-zinc-400'}`}
        >
          {label}
        </p>
        {detail && <p className="mt-0.5 truncate text-xs text-zinc-400">{detail}</p>}
      </div>
      <p
        className={`shrink-0 tabular-nums ${strong ? 'text-base font-semibold' : 'text-sm font-medium'} ${toneCls}`}
      >
        {value}
      </p>
    </div>
  );
}

export default async function SnapshotBar({ isAdmin }: { isAdmin: boolean }) {
  const snap = await getSnapshot();

  const bookingsDetail =
    [
      snap.pending > 0 && `${snap.pending} pending`,
      snap.confirmed > 0 && `${snap.confirmed} confirmed`,
      snap.completed > 0 && `${snap.completed} done`,
      snap.noShow > 0 && `${snap.noShow} no-show`,
    ]
      .filter(Boolean)
      .join(' · ') || 'none yet';

  const revenueDetail =
    snap.revenueByMode.length === 0
      ? 'no payments yet'
      : snap.revenueByMode.map((m) => `${m.name} ${fmt(m.total)}`).join(' · ');

  return (
    <div className="rounded-lg border border-zinc-200 bg-white px-4 py-1.5 dark:border-zinc-800 dark:bg-zinc-900">
      <p className="pt-2 text-xs font-medium uppercase tracking-wide text-zinc-500">Today</p>
      <div className="divide-y divide-zinc-100 dark:divide-zinc-800">
        <Row label="Bookings" value={snap.total} detail={bookingsDetail} />
        {isAdmin && (
          <>
            <Row label="Revenue" value={fmt(snap.totalRevenue)} detail={revenueDetail} />
            <Row
              label="Expenses"
              value={fmt(snap.totalExpenses)}
              detail={snap.totalExpenses > 0 ? undefined : 'none yet'}
              tone={snap.totalExpenses > 0 ? 'negative' : undefined}
            />
            <Row
              label="Cash flow"
              value={fmt(snap.cashFlow)}
              strong
              tone={snap.cashFlow < 0 ? 'negative' : snap.cashFlow > 0 ? 'positive' : undefined}
            />
          </>
        )}
      </div>
    </div>
  );
}
