import { and, asc, eq, isNull } from 'drizzle-orm';
import Link from 'next/link';
import { db } from '@/db';
import { bookingReceipts, bookings, clients, packages } from '@/db/schema';
import { fmtPhDate, fmtPhTime } from '@/lib/timezone';

/**
 * Online bookings whose GCash receipt nobody has checked yet. Hidden when there
 * are none. Only pending bookings: a cancelled one has nothing left to verify.
 */
export default async function ReceiptsToVerify() {
  const rows = await db
    .select({
      id: bookings.id,
      startsAt: bookings.startsAt,
      clientName: clients.name,
      packageName: packages.name,
      claimedAmount: bookingReceipts.claimedAmount,
    })
    .from(bookingReceipts)
    .innerJoin(bookings, eq(bookingReceipts.bookingId, bookings.id))
    .leftJoin(clients, eq(bookings.clientId, clients.id))
    .leftJoin(packages, eq(bookings.packageId, packages.id))
    .where(and(isNull(bookingReceipts.verifiedAt), eq(bookings.status, 'pending')))
    .orderBy(asc(bookings.startsAt));

  if (rows.length === 0) return null;

  return (
    <section className="rounded-lg border border-amber-300 bg-amber-50/60 px-4 py-3 dark:border-amber-800 dark:bg-amber-950/20">
      <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
        {rows.length} online booking{rows.length === 1 ? '' : 's'} to verify
      </h2>
      <ul className="mt-2 divide-y divide-amber-200/70 text-sm dark:divide-amber-900/40">
        {rows.map((r) => (
          <li key={r.id}>
            <Link
              href={`/admin/bookings/${r.id}#gcash-receipt`}
              className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2 hover:underline"
            >
              <span className="font-medium text-zinc-900 underline underline-offset-2 dark:text-zinc-100">
                {r.clientName ?? '—'}
              </span>
              <span className="text-zinc-600 dark:text-zinc-400">
                {r.packageName} · {fmtPhDate.format(r.startsAt)}, {fmtPhTime.format(r.startsAt)} ·
                sent ₱{parseFloat(r.claimedAmount).toLocaleString('en-PH')}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
