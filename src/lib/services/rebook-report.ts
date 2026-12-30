'use server';

// Server Actions (callable from the browser): each one gates on requireModule().

import { and, eq, isNotNull, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { db } from '@/db';
import { addons, bookingAddons, bookings, clients } from '@/db/schema';
import { requireModule } from '@/lib/permissions';

export interface RebookRow {
  id: string;
  client: string;
  originalId: string;
  originalStartsAt: Date;
  /** pending / confirmed / no_show / cancelled; null on rebooks made before this was kept. */
  originalStatus: string | null;
  newStartsAt: Date;
  rebookedOn: Date;
  fee: number;
}

export interface RebookTally {
  /** Rebooks made this month (by the day the rebook was made). */
  rebooks: number;
  /** Of those, how many were a no-show first. */
  rebooksFromNoShow: number;
  /** No-show sessions this month: still marked no-show, or rebooked after one. */
  noShows: number;
  /** Rescheduling fees charged on this month's rebooks. */
  fees: number;
  rows: RebookRow[];
}

const phDay = (col: unknown) => sql`(${col} AT TIME ZONE 'Asia/Manila')::date`;

/** Rebooks and no-shows for one month (PH calendar). */
export async function getRebookTally(year: number, month: number): Promise<RebookTally> {
  await requireModule('cashflow');
  const next = month === 12 ? { y: year + 1, m: 1 } : { y: year, m: month + 1 };
  const start = `${year}-${String(month).padStart(2, '0')}-01`;
  const end = `${next.y}-${String(next.m).padStart(2, '0')}-01`;

  const original = alias(bookings, 'original');
  const fee = db.$with('fee').as(
    db
      .select({
        bookingId: bookingAddons.bookingId,
        amount: sql<string>`SUM(${bookingAddons.unitPrice} * ${bookingAddons.qty})`.as('amount'),
      })
      .from(bookingAddons)
      .innerJoin(addons, eq(bookingAddons.addonId, addons.id))
      .where(isNotNull(addons.pricePercent))
      .groupBy(bookingAddons.bookingId),
  );

  const rows = await db
    .with(fee)
    .select({
      id: bookings.id,
      client: clients.name,
      originalId: original.id,
      originalStartsAt: original.startsAt,
      originalStatus: bookings.rebookedFromStatus,
      newStartsAt: bookings.startsAt,
      rebookedOn: bookings.createdAt,
      fee: sql<string>`COALESCE(${fee.amount}, 0)`.mapWith(Number),
    })
    .from(bookings)
    .innerJoin(original, eq(bookings.rebookedFromId, original.id))
    .leftJoin(clients, eq(bookings.clientId, clients.id))
    .leftJoin(fee, eq(fee.bookingId, bookings.id))
    .where(
      and(
        sql`${phDay(bookings.createdAt)} >= ${start}`,
        sql`${phDay(bookings.createdAt)} < ${end}`,
      ),
    )
    .orderBy(bookings.createdAt);

  // No-show sessions this month: marked no-show, or rebooked from a no-show.
  const [noShow] = await db
    .select({
      n: sql<number>`COUNT(*)`.mapWith(Number),
    })
    .from(bookings)
    .where(
      and(
        sql`${phDay(bookings.startsAt)} >= ${start}`,
        sql`${phDay(bookings.startsAt)} < ${end}`,
        sql`(${bookings.status} = 'no_show' OR EXISTS (
          SELECT 1 FROM bookings nb
          WHERE nb.rebooked_from_id = ${bookings.id} AND nb.rebooked_from_status = 'no_show'
        ))`,
      ),
    );

  const list: RebookRow[] = rows.map((r) => ({
    ...r,
    client: r.client ?? '—',
    fee: Math.round(r.fee * 100) / 100,
  }));
  return {
    rebooks: list.length,
    rebooksFromNoShow: list.filter((r) => r.originalStatus === 'no_show').length,
    noShows: noShow?.n ?? 0,
    fees: Math.round(list.reduce((s, r) => s + r.fee, 0) * 100) / 100,
    rows: list,
  };
}
