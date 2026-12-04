import { phDateStr } from './timezone';

/**
 * "Advance booking" classification — a purely computed, display-only signal.
 * Not stored on the row and not part of `booking_status`; recomputed on read
 * from `startsAt` vs "today" (PH calendar date), so it updates automatically
 * as the event date approaches.
 */

/**
 * True when the event's PH calendar date is tomorrow or later relative to
 * `now`'s PH calendar date — i.e. not a booking scheduled for today.
 */
export function isAdvanceBooking(startsAt: Date, now: Date = new Date()): boolean {
  return phDateStr(startsAt) > phDateStr(now);
}

/**
 * Default "date paid" for a payment form: today, or the session's date when
 * the session was on an earlier day (a booking or payment entered late).
 * Dates are "YYYY-MM-DD" in PH time.
 */
export function defaultPaidOn(sessionDate: string, today: string = phDateStr()): string {
  return sessionDate && sessionDate < today ? sessionDate : today;
}

export type PaidAtResult = { ok: true; paidAt: Date } | { ok: false; error: string };

/**
 * When a payment entered now was actually collected, from the form's "date
 * paid" (PH "YYYY-MM-DD"). Today (or blank) is now. An earlier day is the
 * session's start time if it was the session day, otherwise noon PH, so the
 * payment lands on the right day in the audit. A future date is rejected.
 */
export function resolvePaidAt(
  paidOn: string | null | undefined,
  sessionStart: Date,
  now: Date = new Date(),
): PaidAtResult {
  const today = phDateStr(now);
  if (!paidOn || paidOn === today) return { ok: true, paidAt: now };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn) || Number.isNaN(Date.parse(paidOn))) {
    return { ok: false, error: 'Enter a valid date paid.' };
  }
  if (paidOn > today) return { ok: false, error: 'Date paid can’t be in the future.' };
  if (paidOn === phDateStr(sessionStart)) return { ok: true, paidAt: sessionStart };
  return { ok: true, paidAt: new Date(`${paidOn}T12:00:00+08:00`) };
}
