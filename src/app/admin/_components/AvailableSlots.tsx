import { and, gte, lt, notInArray } from 'drizzle-orm';
import { db } from '@/db';
import { bookings } from '@/db/schema';
import { computeFreeSlots } from '@/lib/availability';
import { getStoreHours, parseHourFractional } from '@/lib/store-settings';
import { fmtPhTime, phDayBounds } from '@/lib/timezone';

const fmtTime = fmtPhTime;

const CANCELLED_STATUSES = ['cancelled'] as const;

async function getFreeSlots() {
  const { start: today, end: tomorrow } = phDayBounds();

  const [rows, storeHours] = await Promise.all([
    db
      .select({ startsAt: bookings.startsAt, endsAt: bookings.endsAt })
      .from(bookings)
      .where(
        and(
          gte(bookings.startsAt, today),
          lt(bookings.startsAt, tomorrow),
          notInArray(bookings.status, [...CANCELLED_STATUSES]),
        ),
      ),
    getStoreHours(),
  ]);

  return {
    slots: computeFreeSlots(
      today,
      rows,
      {
        openHour: parseHourFractional(storeHours.openTime),
        closeHour: parseHourFractional(storeHours.closeTime),
      },
      new Date(),
    ),
    storeHours,
  };
}

export default async function AvailableSlots() {
  const { slots, storeHours } = await getFreeSlots();

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-zinc-200 bg-white px-4 py-2.5 dark:border-zinc-800 dark:bg-zinc-900/60">
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300">
        <svg
          viewBox="0 0 20 20"
          fill="currentColor"
          aria-hidden="true"
          className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400"
        >
          <path
            fillRule="evenodd"
            d="M10 18a8 8 0 1 0 0-16 8 8 0 0 0 0 16Zm.75-12.5a.75.75 0 0 0-1.5 0V10c0 .2.08.39.22.53l2.5 2.5a.75.75 0 1 0 1.06-1.06l-2.28-2.28V5.5Z"
            clipRule="evenodd"
          />
        </svg>
        Open slots today
      </span>
      <span className="text-xs text-zinc-400 dark:text-zinc-500">
        Store hours {storeHours.openTime} – {storeHours.closeTime}
      </span>

      {slots.length === 0 ? (
        <span className="text-xs text-zinc-400 dark:text-zinc-500">
          No open slots remaining today.
        </span>
      ) : (
        <div className="flex max-w-full flex-wrap gap-1.5">
          {slots.map((slot) => (
            <span
              key={slot.start.getTime()}
              className="inline-flex shrink-0 items-center rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 ring-1 ring-emerald-200 ring-inset dark:bg-emerald-950/30 dark:text-emerald-400 dark:ring-emerald-800"
            >
              {fmtTime.format(slot.start)} – {fmtTime.format(slot.end)}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
