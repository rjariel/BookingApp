import { and, asc, eq, gte, inArray, lt } from 'drizzle-orm';
import Link from 'next/link';
import { db } from '@/db';
import { bookingPayments, bookings, clients, packages, paymentModes } from '@/db/schema';
import { paidByLabel } from '@/lib/payment-methods';
import { overpaidAmount } from '@/lib/pricing';
import { fmtPhDate, fmtPhTime, phDateStr, phDayBounds } from '@/lib/timezone';
import StatusBadge from '../bookings/_components/StatusBadge';

const fmtTime = fmtPhTime;

async function getBookingsForDate(date: string) {
  const { start, end } = phDayBounds(new Date(`${date}T00:00:00+08:00`));

  const rows = await db
    .select({
      id: bookings.id,
      status: bookings.status,
      startsAt: bookings.startsAt,
      endsAt: bookings.endsAt,
      amountTotal: bookings.amountTotal,
      amountPaid: bookings.amountPaid,
      paymentStatus: bookings.paymentStatus,
      client: { name: clients.name },
      package: { name: packages.name },
    })
    .from(bookings)
    .leftJoin(clients, eq(bookings.clientId, clients.id))
    .leftJoin(packages, eq(bookings.packageId, packages.id))
    .where(and(gte(bookings.startsAt, start), lt(bookings.startsAt, end)))
    .orderBy(asc(bookings.startsAt));
  if (rows.length === 0) return [];

  // Package and add-ons payments together, as the amounts in the list are.
  const payments = await db
    .select({
      bookingId: bookingPayments.bookingId,
      amount: bookingPayments.amount,
      mode: paymentModes.name,
    })
    .from(bookingPayments)
    .leftJoin(paymentModes, eq(bookingPayments.paymentModeId, paymentModes.id))
    .where(
      inArray(
        bookingPayments.bookingId,
        rows.map((r) => r.id),
      ),
    )
    .orderBy(asc(bookingPayments.paidAt), asc(bookingPayments.createdAt));
  return rows.map((r) => ({
    ...r,
    paidBy: paidByLabel(
      payments
        .filter((p) => p.bookingId === r.id)
        .map((p) => ({ mode: p.mode, amount: parseFloat(p.amount) })),
    ),
  }));
}

export default async function TodaysBookings({ date }: { date?: string } = {}) {
  const selectedDate = date ?? phDateStr();
  const rows = await getBookingsForDate(selectedDate);
  const isToday = selectedDate === phDateStr();
  const dateLabel = fmtPhDate.format(new Date(`${selectedDate}T12:00:00+08:00`));

  return (
    <section>
      <h2 className="mb-3 text-sm font-semibold text-zinc-700 dark:text-zinc-300">
        {isToday ? "Today's bookings" : `Bookings on ${dateLabel}`}{' '}
        <span className="font-normal text-zinc-400">({rows.length})</span>
      </h2>
      {rows.length === 0 ? (
        <div className="rounded-lg border border-dashed border-zinc-200 py-10 text-center dark:border-zinc-700">
          <p className="text-sm text-zinc-400">
            No bookings scheduled {isToday ? 'for today' : `on ${dateLabel}`}.
          </p>
        </div>
      ) : (
        <div className="divide-y divide-zinc-100 rounded-lg border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-700">
          {rows.map((row) => (
            <Link
              key={row.id}
              href={`/admin/bookings/${row.id}`}
              className="flex flex-col gap-2 px-4 py-3 transition-colors hover:bg-zinc-50 sm:flex-row sm:items-center sm:justify-between dark:hover:bg-zinc-800/50"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-zinc-900 dark:text-zinc-100">
                  {row.client?.name ?? '—'}
                </p>
                <p className="mt-0.5 text-xs text-zinc-500">
                  {row.package?.name} ·{' '}
                  <span className="whitespace-nowrap">
                    {fmtTime.format(row.startsAt)} – {fmtTime.format(row.endsAt)}
                  </span>
                </p>
              </div>
              {/* Phones: amount + badge on a second line; sm and up: on the right */}
              <div className="flex items-center justify-between gap-3 sm:ml-4 sm:shrink-0 sm:justify-end">
                <div className="sm:text-right">
                  <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
                    ₱
                    {parseFloat(row.amountTotal).toLocaleString('en-PH', {
                      minimumFractionDigits: 2,
                    })}
                  </p>
                  {row.paymentStatus === 'partial' && (
                    <p className="text-xs text-orange-500">
                      ₱
                      {parseFloat(row.amountPaid).toLocaleString('en-PH', {
                        minimumFractionDigits: 2,
                      })}{' '}
                      paid · ₱
                      {(parseFloat(row.amountTotal) - parseFloat(row.amountPaid)).toLocaleString(
                        'en-PH',
                        { minimumFractionDigits: 2 },
                      )}{' '}
                      due
                    </p>
                  )}
                  {row.paymentStatus === 'unpaid' && <p className="text-xs text-red-500">Unpaid</p>}
                  {row.paymentStatus === 'paid' &&
                    (() => {
                      const over = overpaidAmount(
                        parseFloat(row.amountTotal),
                        parseFloat(row.amountPaid),
                      );
                      return over > 0 ? (
                        <p className="text-xs font-medium text-amber-600 dark:text-amber-400">
                          Overpaid ₱{over.toLocaleString('en-PH', { minimumFractionDigits: 2 })}
                        </p>
                      ) : (
                        <p className="text-xs text-emerald-600 dark:text-emerald-400">Paid</p>
                      );
                    })()}
                  {row.paidBy && <p className="text-xs text-zinc-500">{row.paidBy}</p>}
                </div>
                <StatusBadge status={row.status} />
              </div>
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}
