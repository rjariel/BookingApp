import 'server-only';
import { and, gte, lt, notInArray } from 'drizzle-orm';
import type { db } from '@/db';
import { bookings } from '@/db/schema';
import {
  bookableStartTimes,
  computeFreeSlots,
  type StartTimeOption,
  startTimeOptions,
} from '@/lib/availability';
import { BOOKING_LEAD_MIN, BOOKING_STEP_MIN } from '@/lib/online-booking';
import { getStoreHours, parseHourFractional } from '@/lib/store-settings';

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Executor = typeof db | Tx;

// Bookings that no longer hold their time.
const RELEASED_STATUSES = ['cancelled', 'rebooked'] as const;

/**
 * One PH day's live bookings, opening hours and free ranges. Used by `/book`
 * (with a lead time) and by the staff booking form (without one).
 */
export async function loadDaySchedule(ex: Executor, date: string) {
  const dayStart = new Date(`${date}T00:00:00+08:00`);
  const dayEnd = new Date(dayStart.getTime() + 86_400_000);

  const [rows, hours] = await Promise.all([
    ex
      .select({ startsAt: bookings.startsAt, endsAt: bookings.endsAt })
      .from(bookings)
      .where(
        and(
          // Starts before the day ends and ends after it begins: also catches
          // a session that started the previous evening.
          lt(bookings.startsAt, dayEnd),
          gte(bookings.endsAt, dayStart),
          notInArray(bookings.status, [...RELEASED_STATUSES]),
        ),
      ),
    getStoreHours(),
  ]);

  const openHour = parseHourFractional(hours.openTime);
  const closeHour = parseHourFractional(hours.closeTime);
  return {
    rows,
    free: computeFreeSlots(dayStart, rows, { openHour, closeHour }),
    windowStart: new Date(dayStart.getTime() + openHour * 3_600_000),
    windowEnd: new Date(dayStart.getTime() + closeHour * 3_600_000),
  };
}

async function loadDay(ex: Executor, date: string, now: Date) {
  const day = await loadDaySchedule(ex, date);
  return { ...day, earliest: new Date(now.getTime() + BOOKING_LEAD_MIN * 60_000) };
}

/**
 * Start times a client can book on the PH day `date` ("YYYY-MM-DD") for a
 * session of `durationMin` minutes. The studio is treated as one room: any
 * live booking that day blocks its time, whoever it's assigned to. Pass the
 * transaction as `ex` to re-check inside it before inserting.
 */
export async function loadBookableStartTimes(
  ex: Executor,
  date: string,
  durationMin: number,
  now: Date = new Date(),
): Promise<Date[]> {
  const day = await loadDay(ex, date, now);
  return bookableStartTimes(day.free, durationMin, day.windowStart, BOOKING_STEP_MIN, day.earliest);
}

/**
 * The full start-time grid for the booking form: bookable times plus the ones
 * that are booked or don't fit, so the form can show them greyed out. Only
 * times are exposed, never who booked them.
 */
export async function loadStartTimeOptions(
  ex: Executor,
  date: string,
  durationMin: number,
  now: Date = new Date(),
): Promise<StartTimeOption[]> {
  const day = await loadDay(ex, date, now);
  return startTimeOptions(
    day.free,
    day.rows,
    durationMin,
    day.windowStart,
    day.windowEnd,
    BOOKING_STEP_MIN,
    day.earliest,
  );
}
