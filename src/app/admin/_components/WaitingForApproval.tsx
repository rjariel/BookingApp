import { and, asc, eq, gte, lt, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import Link from 'next/link';
import { db } from '@/db';
import { bookings, clients, packages, paymentModes } from '@/db/schema';
import { fmtPhDate, fmtPhTime, phDayBounds } from '@/lib/timezone';

const paidModes = alias(paymentModes, 'paid_payment_modes');

/** Most rows shown; the rest are counted below the list. */
const LIMIT = 10;

/**
 * Bookings still `pending`: waiting for staff to check the payment and press
 * Confirm (or Cancel). Online requests from `/book` land here with the mode of
 * payment the client picked. Sessions from today onward are listed; older
 * pending ones (a session that already passed) are only counted. Hidden when
 * there are none.
 */
export default async function WaitingForApproval() {
  const { start: todayStart } = phDayBounds();
  const upcoming = db
    .select({
      id: bookings.id,
      startsAt: bookings.startsAt,
      amountTotal: bookings.amountTotal,
      createdBy: bookings.createdBy,
      clientName: clients.name,
      packageName: packages.name,
      // What the client picked on /book, else the mode already used to pay.
      preferredMode: paymentModes.name,
      paidMode: paidModes.name,
    })
    .from(bookings)
    .leftJoin(clients, eq(bookings.clientId, clients.id))
    .leftJoin(packages, eq(bookings.packageId, packages.id))
    .leftJoin(paymentModes, eq(bookings.preferredPaymentModeId, paymentModes.id))
    .leftJoin(paidModes, eq(bookings.paymentModeId, paidModes.id))
    .where(and(eq(bookings.status, 'pending'), gte(bookings.startsAt, todayStart)))
    .orderBy(asc(bookings.startsAt));
  const past = db
    .select({ n: sql<number>`count(*)::int` })
    .from(bookings)
    .where(and(eq(bookings.status, 'pending'), lt(bookings.startsAt, todayStart)));
  const [rows, [pastCount]] = await Promise.all([upcoming, past]);
  const older = pastCount?.n ?? 0;

  if (rows.length === 0 && older === 0) return null;

  return (
    <section aria-labelledby="waiting-for-approval">
      <h2
        id="waiting-for-approval"
        className="mb-3 flex items-center gap-2 text-sm font-semibold text-zinc-700 dark:text-zinc-300"
      >
        Waiting for approval
        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
          {rows.length}
        </span>
      </h2>
      {rows.length === 0 ? (
        <p className="rounded-lg border border-dashed border-zinc-200 px-4 py-6 text-center text-sm text-zinc-400 dark:border-zinc-700">
          No upcoming bookings waiting for approval.
        </p>
      ) : (
        <div className="divide-y divide-zinc-100 rounded-lg border border-amber-300 dark:divide-zinc-800 dark:border-amber-800">
          {rows.slice(0, LIMIT).map((r) => (
            <Link
              key={r.id}
              href={`/admin/bookings/${r.id}`}
              className="flex items-center justify-between gap-4 px-4 py-3 transition-colors hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
            >
              <div className="min-w-0 flex-1">
                <p className="flex min-w-0 items-center gap-1.5 text-sm font-medium text-zinc-900 dark:text-zinc-100">
                  <span className="truncate">{r.clientName ?? '—'}</span>
                  {r.createdBy === null && (
                    <span className="shrink-0 rounded bg-violet-100 px-1.5 py-0.5 text-[11px] font-medium text-violet-700 dark:bg-violet-900/40 dark:text-violet-300">
                      Online
                    </span>
                  )}
                </p>
                <p className="mt-0.5 truncate text-xs text-zinc-500">
                  {r.packageName ?? '—'} · {fmtPhDate.format(r.startsAt)},{' '}
                  {fmtPhTime.format(r.startsAt)}
                </p>
              </div>
              <div className="shrink-0 text-right">
                <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
                  ₱{parseFloat(r.amountTotal).toLocaleString('en-PH', { minimumFractionDigits: 2 })}
                </p>
                {/* Always shown, so a booking with no mode (e.g. booked online before
                    the mode was asked) is flagged instead of silently blank. */}
                <p className="mt-0.5 text-xs text-zinc-500">
                  MOP:{' '}
                  {(r.preferredMode ?? r.paidMode) || (
                    <span className="font-medium text-amber-700 dark:text-amber-400">
                      Not chosen
                    </span>
                  )}
                </p>
              </div>
            </Link>
          ))}
        </div>
      )}
      {rows.length > LIMIT && (
        <p className="mt-2 text-xs text-zinc-500">
          Showing the {LIMIT} soonest of {rows.length}.
        </p>
      )}
      {older > 0 && (
        <p className="mt-2 text-xs text-zinc-500">
          Plus {older} older pending booking{older === 1 ? '' : 's'} whose session date has passed.
          Confirm, complete or cancel them from Bookings.
        </p>
      )}
    </section>
  );
}
