import { and, desc, eq, gte, inArray, lt, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { db } from '@/db';
import { bookingPayments, bookings, clients, packages, paymentModes, users } from '@/db/schema';
import { salesCountedOn } from '@/lib/audit';
import { type PaymentSplit, splitRows } from '@/lib/payment-splits';
import { overpaidAmount } from '@/lib/pricing';
import { PH_TIMEZONE } from '@/lib/timezone';

/**
 * Booking payment ledger. Every change to a booking's amount paid also adds a
 * `booking_payments` row dated when it happened. Money in (the drawer, GCash)
 * follows the day it was collected (`loadDailyPayments`); sales (Total paid)
 * follow `salesDay`, so an advance payment counts on the session day. Server-only (not a Server Action module): the
 * booking actions and report loaders call these after their own permission
 * checks.
 */

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Executor = typeof db | Tx;

export type PaymentBucket = 'package' | 'addons';

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/**
 * Record a change to one bucket's running total. Adds a row for the
 * difference (negative for a correction) using the method just selected. If
 * only the method changed, it's a correction of how the most recent payment
 * was made, so only that bucket's latest row takes the new method. Earlier
 * payments (e.g. a cash deposit on a past day) keep their method, so past
 * days' cash figures don't change.
 */
export async function recordBucketChange(
  ex: Executor,
  change: {
    bookingId: string;
    bucket: PaymentBucket;
    oldAmount: number;
    newAmount: number;
    oldModeId: string | null;
    newModeId: string | null;
    recordedBy: string | null;
    /** When the money was collected, if not now (a payment entered late). */
    paidAt?: Date;
    /**
     * Parts of an increase paid with other methods (checked with `splitError`
     * first). Each becomes its own row; the rest stays on `newModeId`.
     */
    splits?: PaymentSplit[];
  },
): Promise<void> {
  const delta = round2(change.newAmount - change.oldAmount);
  if (delta !== 0) {
    const rows =
      delta > 0 && change.splits && change.splits.length > 0
        ? splitRows(delta, change.newModeId, change.splits)
        : [{ modeId: change.newModeId, amount: delta }];
    for (const r of rows) {
      await ex.insert(bookingPayments).values({
        bookingId: change.bookingId,
        bucket: change.bucket,
        amount: r.amount.toFixed(2),
        paymentModeId: r.modeId,
        recordedBy: change.recordedBy,
        ...(change.paidAt && { paidAt: change.paidAt }),
      });
    }
  } else if ((change.newModeId ?? null) !== (change.oldModeId ?? null)) {
    const [latest] = await ex
      .select({ id: bookingPayments.id })
      .from(bookingPayments)
      .where(
        and(
          eq(bookingPayments.bookingId, change.bookingId),
          eq(bookingPayments.bucket, change.bucket),
        ),
      )
      .orderBy(desc(bookingPayments.paidAt), desc(bookingPayments.createdAt))
      .limit(1);
    if (latest) {
      await ex
        .update(bookingPayments)
        .set({ paymentModeId: change.newModeId })
        .where(eq(bookingPayments.id, latest.id));
    }
  }
}

/** A payment counts as cash when its method is "Cash" or was left unspecified. */
const isCashMode = sql`(${paymentModes.name} IS NULL OR lower(${paymentModes.name}) = 'cash')`;

/**
 * "YYYY-MM-DD" (PH calendar) of a payment. The timezone is inlined (it's a
 * constant) so the SELECT and GROUP BY expressions are identical; as bound
 * parameters they'd be $1 and $4 and Postgres would reject the grouping.
 */
const paidDay = sql<string>`to_char(${bookingPayments.paidAt} AT TIME ZONE ${sql.raw(`'${PH_TIMEZONE}'`)}, 'YYYY-MM-DD')`;

/** "YYYY-MM-DD" (PH calendar) of a booking's session. Needs `bookings` joined. */
const sessionDay = sql<string>`to_char(${bookings.startsAt} AT TIME ZONE ${sql.raw(`'${PH_TIMEZONE}'`)}, 'YYYY-MM-DD')`;

/**
 * The day a payment counts as sales: the later of the day it was paid and the
 * session day, so an advance payment counts on the session day (see
 * `salesCountedOn` in src/lib/audit.ts). Needs `bookings` joined.
 */
export const salesDay = sql<string>`GREATEST(${paidDay}, ${sessionDay})`;

/**
 * Bookings that still count (not pending, cancelled, no-show or rebooked).
 * Used for the overpayment list only: income counts every payment whatever
 * the booking's status, because deposits are non-refundable (see
 * `loadDailyPayments`).
 */
const countedStatus = sql`${bookings.status} IN ('completed','confirmed')`;

function phStart(day: string): Date {
  return new Date(`${day}T00:00:00+08:00`);
}

/**
 * Booking payments per PH calendar day in [startDay, endDayExclusive):
 * `total` across every method, `cash` for the part paid in cash.
 */
export async function loadDailyPayments(
  startDay: string,
  endDayExclusive: string,
): Promise<Map<string, { total: number; cash: number }>> {
  const rows = await db
    .select({
      date: paidDay,
      total: sql<string>`COALESCE(SUM(${bookingPayments.amount}), 0)`,
      cash: sql<string>`COALESCE(SUM(CASE WHEN ${isCashMode} THEN ${bookingPayments.amount} ELSE 0 END), 0)`,
    })
    .from(bookingPayments)
    .leftJoin(paymentModes, eq(bookingPayments.paymentModeId, paymentModes.id))
    // No booking-status filter: deposits are non-refundable, so money
    // collected stays on the day it was paid even if the booking is later
    // cancelled, marked no-show, rebooked, or is still pending. Filtering on
    // the current status would rewrite past days after their EOD was filed.
    .where(
      and(
        gte(bookingPayments.paidAt, phStart(startDay)),
        lt(bookingPayments.paidAt, phStart(endDayExclusive)),
      ),
    )
    .groupBy(paidDay);

  return new Map(
    rows.map((r) => [r.date, { total: parseFloat(r.total), cash: parseFloat(r.cash) }]),
  );
}

/**
 * Booking sales per PH day in [startDay, endDayExclusive): each payment on its
 * sales day (`salesDay`), so an advance payment counts on the session day.
 * Like `loadDailyPayments`, no status filter: deposits are non-refundable, so
 * a cancelled, no-show or rebooked booking's deposit counts on its session
 * day. Cash and GCash checks use `loadDailyPayments` (the day money came in).
 */
export async function loadDailySales(
  startDay: string,
  endDayExclusive: string,
): Promise<Map<string, number>> {
  const rows = await db
    .select({
      date: salesDay,
      total: sql<string>`COALESCE(SUM(${bookingPayments.amount}), 0)`,
    })
    .from(bookingPayments)
    .innerJoin(bookings, eq(bookingPayments.bookingId, bookings.id))
    .where(
      and(
        // A sales day is never before the payment day.
        lt(bookingPayments.paidAt, phStart(endDayExclusive)),
        sql`${salesDay} >= ${startDay}`,
        sql`${salesDay} < ${endDayExclusive}`,
      ),
    )
    .groupBy(salesDay);

  return new Map(rows.map((r) => [r.date, round2(parseFloat(r.total))]));
}

/**
 * Non-cash booking payments (GCash, bank transfers, …) per PH day in
 * [startDay, endDayExclusive), split by payment method, largest first.
 * Methods that net to zero that day (e.g. a payment and its correction) are
 * left out.
 */
export async function loadDailyNonCashByMode(
  startDay: string,
  endDayExclusive: string,
): Promise<Map<string, { mode: string; amount: number }[]>> {
  const rows = await db
    .select({
      date: paidDay,
      mode: paymentModes.name,
      amount: sql<string>`SUM(${bookingPayments.amount})`,
    })
    .from(bookingPayments)
    .innerJoin(paymentModes, eq(bookingPayments.paymentModeId, paymentModes.id))
    .where(
      and(
        sql`NOT ${isCashMode}`,
        gte(bookingPayments.paidAt, phStart(startDay)),
        lt(bookingPayments.paidAt, phStart(endDayExclusive)),
      ),
    )
    .groupBy(paidDay, paymentModes.name);

  const byDay = new Map<string, { mode: string; amount: number }[]>();
  for (const r of rows) {
    const amount = parseFloat(r.amount);
    if (Math.abs(amount) < 0.005) continue;
    const list = byDay.get(r.date) ?? [];
    list.push({ mode: r.mode, amount });
    byDay.set(r.date, list);
  }
  for (const list of byDay.values()) list.sort((a, b) => b.amount - a.amount);
  return byDay;
}

/**
 * Booking payments per PH day in [startDay, endDayExclusive), tallied by
 * payment method (cash and non-cash alike), on the day the money was
 * collected. `count` is the number of payments (corrections, the negative
 * rows, aren't counted); `amount` is the net collected, corrections included.
 * A payment with no method recorded counts as Cash, like the drawer check.
 * Methods that net to zero that day (payments fully reversed by corrections)
 * are left out, like the Audit page's non-cash split.
 */
export async function loadDailyPaymentsByMode(
  startDay: string,
  endDayExclusive: string,
): Promise<{ date: string; mode: string; count: number; amount: number }[]> {
  const modeName = sql<string>`COALESCE(${paymentModes.name}, 'Cash')`;
  const rows = await db
    .select({
      date: paidDay,
      mode: modeName,
      count: sql<string>`COUNT(*) FILTER (WHERE ${bookingPayments.amount} > 0)`,
      amount: sql<string>`COALESCE(SUM(${bookingPayments.amount}), 0)`,
    })
    .from(bookingPayments)
    .leftJoin(paymentModes, eq(bookingPayments.paymentModeId, paymentModes.id))
    .where(
      and(
        gte(bookingPayments.paidAt, phStart(startDay)),
        lt(bookingPayments.paidAt, phStart(endDayExclusive)),
      ),
    )
    .groupBy(paidDay, modeName);

  return rows
    .map((r) => ({
      date: r.date,
      mode: r.mode,
      count: Number(r.count),
      amount: round2(parseFloat(r.amount)),
    }))
    .filter((r) => Math.abs(r.amount) >= 0.005);
}

export interface DayBookingPayment {
  date: string;
  bookingId: string;
  client: string;
  packageName: string;
  /** Collected for this booking that day (package + add-ons, every method). */
  amount: number;
  /** Methods with money moving that day; "Cash" stands in for payments with no method. */
  modes: string[];
  /** Net per method that day, largest first (a correction can make one negative). */
  byMode: { mode: string; amount: number }[];
  /** The booking's full price (package + add-ons). */
  bookingTotal: number;
  /** Session date, "YYYY-MM-DD" (PH). Later than `date` = paid in advance. */
  sessionDate: string;
  /** Paid on earlier days. */
  paidBefore: number;
  /** Those earlier payments, one per PH day, oldest first (e.g. the deposit). */
  earlierPayments: { date: string; amount: number; modes: string[] }[];
  /** Still owed at the end of this day (total − everything paid up to it). */
  balanceAfter: number;
  /** Booking status now, e.g. "cancelled" for a forfeited deposit. */
  status: string;
  /**
   * What this booking adds to the day's sales (Total paid): 0 for an advance
   * for a later session; on the session day, everything paid up to it.
   */
  counted: number;
  /**
   * Listed only because this is the session day and it was paid in advance:
   * nothing was collected for it today (`amount` is 0), but what was paid
   * before counts in today's sales (`counted`). A session-day payment
   * (add-ons, balance) is a normal row.
   */
  sessionOnly?: boolean;
}

/**
 * Booking payments per PH day in [startDay, endDayExclusive), one entry per
 * booking per day, in the order they were collected. Same rules as
 * `loadDailyPayments` (no status filter), so each day's amounts add up to its
 * total paid. Bookings whose payments net to zero that day are left out.
 */
export async function loadDailyBookingPayments(
  startDay: string,
  endDayExclusive: string,
): Promise<Map<string, DayBookingPayment[]>> {
  const rows = await db
    .select({
      date: paidDay,
      bookingId: bookings.id,
      client: clients.name,
      packageName: packages.name,
      bookingTotal: bookings.amountTotal,
      status: bookings.status,
      sessionDate: sessionDay,
      amount: sql<string>`SUM(${bookingPayments.amount})`,
      firstPaidAt: sql<string>`MIN(${bookingPayments.paidAt})`,
    })
    .from(bookingPayments)
    .innerJoin(bookings, eq(bookingPayments.bookingId, bookings.id))
    .innerJoin(clients, eq(bookings.clientId, clients.id))
    .innerJoin(packages, eq(bookings.packageId, packages.id))
    .leftJoin(paymentModes, eq(bookingPayments.paymentModeId, paymentModes.id))
    .where(
      and(
        gte(bookingPayments.paidAt, phStart(startDay)),
        lt(bookingPayments.paidAt, phStart(endDayExclusive)),
      ),
    )
    .groupBy(paidDay, bookings.id, clients.name, packages.name)
    .orderBy(sql`MIN(${bookingPayments.paidAt})`);

  // Net per method, per booking per day. A booking is listed when any method
  // moved, even if the day nets to zero (e.g. +₱149 cash and a −₱149 GCash
  // correction), so cash in the drawer always has a name next to it.
  const modeName = sql<string>`COALESCE(${paymentModes.name}, 'Cash')`;
  const modeRows = await db
    .select({
      date: paidDay,
      bookingId: bookingPayments.bookingId,
      mode: modeName,
      amount: sql<string>`SUM(${bookingPayments.amount})`,
    })
    .from(bookingPayments)
    .leftJoin(paymentModes, eq(bookingPayments.paymentModeId, paymentModes.id))
    .where(
      and(
        gte(bookingPayments.paidAt, phStart(startDay)),
        lt(bookingPayments.paidAt, phStart(endDayExclusive)),
      ),
    )
    .groupBy(paidDay, bookingPayments.bookingId, modeName);
  const byModeFor = new Map<string, { mode: string; amount: number }[]>();
  for (const m of modeRows) {
    const amount = round2(parseFloat(m.amount));
    if (Math.abs(amount) < 0.005) continue;
    const key = `${m.date}|${m.bookingId}`;
    const list = byModeFor.get(key) ?? [];
    list.push({ mode: m.mode, amount });
    byModeFor.set(key, list);
  }
  for (const list of byModeFor.values()) list.sort((a, b) => b.amount - a.amount);

  // Paid on each earlier day, per booking, so every row knows the balance as of
  // its own day (stable: a later payment doesn't change a past day's figure).
  const bookingIds = [...new Set(rows.map((r) => r.bookingId))];
  const history =
    bookingIds.length === 0
      ? []
      : await db
          .select({
            bookingId: bookingPayments.bookingId,
            date: paidDay,
            amount: sql<string>`SUM(${bookingPayments.amount})`,
            modes: sql<
              string[]
            >`array_agg(DISTINCT COALESCE(${paymentModes.name}, 'Cash') ORDER BY COALESCE(${paymentModes.name}, 'Cash'))`,
          })
          .from(bookingPayments)
          .leftJoin(paymentModes, eq(bookingPayments.paymentModeId, paymentModes.id))
          .where(
            and(
              inArray(bookingPayments.bookingId, bookingIds),
              lt(bookingPayments.paidAt, phStart(endDayExclusive)),
            ),
          )
          .groupBy(bookingPayments.bookingId, paidDay);
  const earlierDays = (bookingId: string, day: string) =>
    history
      .filter((h) => h.bookingId === bookingId && h.date < day)
      .map((h) => ({ date: h.date, amount: round2(parseFloat(h.amount)), modes: h.modes }))
      .sort((a, b) => a.date.localeCompare(b.date));
  const paidBeforeDay = (bookingId: string, day: string) =>
    earlierDays(bookingId, day).reduce((sum, h) => sum + h.amount, 0);

  const byDay = new Map<string, DayBookingPayment[]>();
  for (const r of rows) {
    const amount = parseFloat(r.amount);
    const byMode = byModeFor.get(`${r.date}|${r.bookingId}`) ?? [];
    if (byMode.length === 0) continue;
    const paidBefore = round2(paidBeforeDay(r.bookingId, r.date));
    const list = byDay.get(r.date) ?? [];
    list.push({
      date: r.date,
      bookingId: r.bookingId,
      client: r.client,
      packageName: r.packageName,
      amount,
      modes: byMode.map((m) => m.mode),
      byMode,
      bookingTotal: parseFloat(r.bookingTotal),
      sessionDate: r.sessionDate,
      paidBefore,
      earlierPayments: earlierDays(r.bookingId, r.date).filter((h) => Math.abs(h.amount) >= 0.005),
      balanceAfter: round2(parseFloat(r.bookingTotal) - paidBefore - amount),
      status: r.status,
      counted: salesCountedOn({ amount, paidBefore, sessionDate: r.sessionDate }, r.date),
    });
    byDay.set(r.date, list);
  }
  return byDay;
}

/**
 * Sessions in [startDay, endDayExclusive) that were paid (in part or in full)
 * on an earlier day, keyed by session day: what was paid before counts in the
 * session day's sales (`counted`). Amount 0 (nothing collected that day);
 * `earlierPayments` holds what was paid before. Every status is included,
 * like `loadDailySales`: a cancelled or rebooked booking's non-refundable
 * deposit counts on its original session day.
 */
export async function loadPrepaidSessions(
  startDay: string,
  endDayExclusive: string,
): Promise<Map<string, DayBookingPayment[]>> {
  const sessions = await db
    .select({
      bookingId: bookings.id,
      client: clients.name,
      packageName: packages.name,
      bookingTotal: bookings.amountTotal,
      status: bookings.status,
      sessionDate: sessionDay,
    })
    .from(bookings)
    .innerJoin(clients, eq(bookings.clientId, clients.id))
    .innerJoin(packages, eq(bookings.packageId, packages.id))
    .where(
      and(
        gte(bookings.startsAt, phStart(startDay)),
        lt(bookings.startsAt, phStart(endDayExclusive)),
      ),
    )
    .orderBy(bookings.startsAt);
  if (sessions.length === 0) return new Map();

  const history = await db
    .select({
      bookingId: bookingPayments.bookingId,
      date: paidDay,
      amount: sql<string>`SUM(${bookingPayments.amount})`,
      modes: sql<
        string[]
      >`array_agg(DISTINCT COALESCE(${paymentModes.name}, 'Cash') ORDER BY COALESCE(${paymentModes.name}, 'Cash'))`,
    })
    .from(bookingPayments)
    .leftJoin(paymentModes, eq(bookingPayments.paymentModeId, paymentModes.id))
    .where(
      and(
        inArray(
          bookingPayments.bookingId,
          sessions.map((x) => x.bookingId),
        ),
        lt(bookingPayments.paidAt, phStart(endDayExclusive)),
      ),
    )
    .groupBy(bookingPayments.bookingId, paidDay);

  const byDay = new Map<string, DayBookingPayment[]>();
  for (const x of sessions) {
    const earlierPayments = history
      .filter((h) => h.bookingId === x.bookingId && h.date < x.sessionDate)
      .map((h) => ({ date: h.date, amount: round2(parseFloat(h.amount)), modes: h.modes }))
      .filter((h) => Math.abs(h.amount) >= 0.005)
      .sort((a, b) => a.date.localeCompare(b.date));
    const paidBefore = round2(earlierPayments.reduce((sum, h) => sum + h.amount, 0));
    if (Math.abs(paidBefore) < 0.005) continue;
    const total = parseFloat(x.bookingTotal);
    const list = byDay.get(x.sessionDate) ?? [];
    list.push({
      date: x.sessionDate,
      bookingId: x.bookingId,
      client: x.client,
      packageName: x.packageName,
      amount: 0,
      modes: [],
      byMode: [],
      bookingTotal: total,
      sessionDate: x.sessionDate,
      paidBefore,
      earlierPayments,
      balanceAfter: round2(total - paidBefore),
      status: x.status,
      counted: paidBefore,
      sessionOnly: true,
    });
    byDay.set(x.sessionDate, list);
  }
  return byDay;
}

export interface DayOverpayment {
  date: string;
  bookingId: string;
  client: string;
  amount: number;
}

/**
 * Overpaid bookings, each placed on the day of its latest payment (the one
 * that took it over the total), for latest-payment days in the range.
 */
export async function loadOverpayments(
  startDay: string,
  endDayExclusive: string,
): Promise<DayOverpayment[]> {
  const lastPaid = alias(bookingPayments, 'last_paid');
  const rows = await db
    .select({
      bookingId: bookings.id,
      client: clients.name,
      amountTotal: bookings.amountTotal,
      amountPaid: bookings.amountPaid,
      lastPaidAt: sql<Date>`MAX(${lastPaid.paidAt})`.mapWith((v) => new Date(v)),
    })
    .from(bookings)
    .innerJoin(clients, eq(bookings.clientId, clients.id))
    .innerJoin(lastPaid, eq(lastPaid.bookingId, bookings.id))
    .where(and(countedStatus, sql`${bookings.amountPaid} - ${bookings.amountTotal} >= 0.01`))
    .groupBy(bookings.id, clients.name)
    .having(
      and(
        // Raw SQL params must be strings (the driver won't serialize a Date here).
        sql`MAX(${lastPaid.paidAt}) >= ${phStart(startDay).toISOString()}::timestamptz`,
        sql`MAX(${lastPaid.paidAt}) < ${phStart(endDayExclusive).toISOString()}::timestamptz`,
      ),
    );

  return rows.map((r) => ({
    date: r.lastPaidAt.toLocaleDateString('en-CA', { timeZone: PH_TIMEZONE }),
    bookingId: r.bookingId,
    client: r.client,
    amount: overpaidAmount(parseFloat(r.amountTotal), parseFloat(r.amountPaid)),
  }));
}

export interface BookingPaymentRow {
  id: string;
  bucket: PaymentBucket;
  amount: number;
  mode: string | null;
  modeId: string | null;
  paidAt: Date;
  recordedBy: string | null;
}

/** A booking's payments, oldest first, for its detail page. */
export async function loadBookingPayments(bookingId: string): Promise<BookingPaymentRow[]> {
  const rows = await db
    .select({
      id: bookingPayments.id,
      bucket: bookingPayments.bucket,
      amount: bookingPayments.amount,
      mode: paymentModes.name,
      modeId: bookingPayments.paymentModeId,
      paidAt: bookingPayments.paidAt,
      recordedBy: users.name,
    })
    .from(bookingPayments)
    .leftJoin(paymentModes, eq(bookingPayments.paymentModeId, paymentModes.id))
    .leftJoin(users, eq(bookingPayments.recordedBy, users.id))
    .where(eq(bookingPayments.bookingId, bookingId))
    .orderBy(bookingPayments.paidAt, bookingPayments.createdAt);

  return rows.map((r) => ({ ...r, amount: parseFloat(r.amount) }));
}
