/**
 * Shared booking-status rules used by both the rebook server action and the
 * pages that decide whether to show rebooking UI. Single source of truth so
 * the eligible-statuses list can't drift between the action and the UI.
 */

/**
 * Statuses a booking can be rebooked from. Excludes 'completed' (job already
 * done) and 'rebooked' (already superseded — rebook the newer booking instead
 * of chaining off an old one).
 */
export const REBOOKABLE_STATUSES = ['pending', 'confirmed', 'no_show', 'cancelled'] as const;

export type RebookableStatus = (typeof REBOOKABLE_STATUSES)[number];

export function isRebookable(status: string): status is RebookableStatus {
  return (REBOOKABLE_STATUSES as readonly string[]).includes(status);
}

/**
 * Whether a booking's package can still be changed. Anyone with the bookings
 * module can edit pending or confirmed bookings; only admins can change the
 * package on a completed one. Cancelled, no-show and rebooked bookings stay
 * locked. Add-ons follow the looser `canEditBookingAddons`.
 */
export function canEditBookingItems(status: string, role: string | undefined): boolean {
  if (status === 'pending' || status === 'confirmed') return true;
  return status === 'completed' && role === 'admin';
}

/**
 * Whether a booking's add-on lines can still be changed. Anyone with the
 * bookings module can edit them on pending, confirmed and completed bookings
 * (clients often buy add-ons at the studio shop after the session).
 * Cancelled, no-show and rebooked bookings stay locked.
 */
export function canEditBookingAddons(status: string): boolean {
  return status === 'pending' || status === 'confirmed' || status === 'completed';
}

/**
 * A 0-minute package uses no studio time (e.g. a past client coming back only
 * to order prints). Its bookings start and end at the same instant, so the
 * double-booking exclusion constraint never sees an overlap.
 */
export function usesStudioTime(durationMin: number): boolean {
  return durationMin > 0;
}

/** "45 min", or "No studio time" for a 0-minute package. */
export function durationLabel(durationMin: number): string {
  return usesStudioTime(durationMin) ? `${durationMin} min` : 'No studio time';
}
