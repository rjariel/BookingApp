import { and, asc, eq, gte, inArray } from 'drizzle-orm';
import Link from 'next/link';
import { db } from '@/db';
import { bookings, clients, packages } from '@/db/schema';
import { isAdvanceBooking } from '@/lib/booking-timing';
import { fmtPhDate, fmtPhTime, phDayBounds } from '@/lib/timezone';
import AdvanceIcon from '../bookings/_components/AdvanceIcon';
import ShowMoreList from './ShowMoreList';

const fmtDate = fmtPhDate;
const fmtTime = fmtPhTime;

/** Rows shown before "Show more". */
const PREVIEW_COUNT = 5;
/** Safety cap on how many upcoming bookings the dashboard loads. */
const UPCOMING_LIMIT = 100;

async function getAdvanceBookings() {
  // "Tomorrow" onward — same PH-calendar-date cutoff as `isAdvanceBooking`.
  const { end: tomorrowStart } = phDayBounds();

  return db
    .select({
      id: bookings.id,
      startsAt: bookings.startsAt,
      endsAt: bookings.endsAt,
      amountTotal: bookings.amountTotal,
      status: bookings.status,
      client: { name: clients.name },
      package: { name: packages.name },
    })
    .from(bookings)
    .leftJoin(clients, eq(bookings.clientId, clients.id))
    .leftJoin(packages, eq(bookings.packageId, packages.id))
    .where(
      and(
        gte(bookings.startsAt, tomorrowStart),
        inArray(bookings.status, ['pending', 'confirmed']),
      ),
    )
    .orderBy(asc(bookings.startsAt))
    .limit(UPCOMING_LIMIT);
}

export default async function AdvanceBookings() {
  const rows = await getAdvanceBookings();

  return (
    <section>
      <h2 className="mb-3 text-sm font-semibold text-zinc-700 dark:text-zinc-300">
        Advance bookings
      </h2>
      {rows.length === 0 ? (
        <div className="rounded-lg border border-dashed border-zinc-200 py-10 text-center dark:border-zinc-700">
          <p className="text-sm text-zinc-400">No bookings scheduled beyond today.</p>
        </div>
      ) : (
        <ShowMoreList previewCount={PREVIEW_COUNT}>
          {rows.map((row) => (
            <Link
              key={row.id}
              href={`/admin/bookings/${row.id}`}
              className="flex items-center justify-between px-4 py-3 transition-colors hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
            >
              <div className="min-w-0 flex-1">
                <p className="flex min-w-0 items-center gap-1.5 text-sm font-medium text-zinc-900 dark:text-zinc-100">
                  {isAdvanceBooking(row.startsAt) && (
                    <AdvanceIcon label="Advance booking: session on a later day" />
                  )}
                  <span className="truncate">{row.client?.name ?? '—'}</span>
                  {/* Pending = staff still need to check the payment and Confirm. */}
                  {row.status === 'pending' && (
                    <span className="shrink-0 rounded bg-red-100 px-1.5 py-0.5 text-[11px] font-medium text-red-700 dark:bg-red-900/40 dark:text-red-300">
                      For approval
                    </span>
                  )}
                </p>
                <p className="mt-0.5 truncate text-xs text-zinc-500">
                  {row.package?.name} · {fmtDate.format(row.startsAt)},{' '}
                  {fmtTime.format(row.startsAt)} – {fmtTime.format(row.endsAt)}
                </p>
              </div>
              <div className="ml-4 shrink-0 text-sm font-medium text-zinc-700 dark:text-zinc-300">
                ₱
                {parseFloat(row.amountTotal).toLocaleString('en-PH', {
                  minimumFractionDigits: 2,
                })}
              </div>
            </Link>
          ))}
        </ShowMoreList>
      )}
    </section>
  );
}
