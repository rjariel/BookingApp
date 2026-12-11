import { STUDIO_FACEBOOK_URL } from './online-booking';

/**
 * Static facts for the public website (not in the DB). Opening times and
 * package prices come from the DB; see the site pages.
 *
 * Address, phone and days open are as in the approved design but still need
 * the owner's confirmation (website handoff Q1).
 */
export const SITE = {
  name: 'The Studio',
  addressLine1: '4606 Mangubat Ave, Zone 4',
  addressLine2: 'Dasmariñas City, Cavite',
  addressFull: '4606 Mangubat Ave, Zone 4, Dasmariñas City, Cavite, Philippines',
  phoneDisplay: '+63 997 664 0777',
  phoneHref: 'tel:+639976640777',
  email: 'thestudiodasma@gmail.com',
  daysLong: 'Monday – Sunday',
  daysShort: 'Mon–Sun',
  facebookUrl: STUDIO_FACEBOOK_URL,
} as const;

export const MAPS_SEARCH_URL = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
  SITE.addressFull,
)}`;

/** Where every "Book a Session" CTA goes: `/book`, or Facebook while online booking is off. */
export type BookCta = { href: string; label: string; external: boolean };

export function bookCta(onlineBookingEnabled: boolean, label = 'Book a Session'): BookCta {
  return onlineBookingEnabled
    ? { href: '/book', label, external: false }
    : { href: SITE.facebookUrl, label: 'Message us to book', external: true };
}

/** "HH:MM" (24 h) → "10:00 AM", or "10 AM" when `short` and on the hour. */
export function fmtClock(hhmm: string, short = false): string {
  const [hRaw = '0', mRaw = '0'] = hhmm.split(':');
  const h = Number(hRaw);
  const m = Number(mRaw);
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  if (short && m === 0) return `${h12} ${suffix}`;
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}

/** Location row: "10:00 AM – 7:00 PM". Footer: "10 AM–7 PM". */
export function fmtHours(open: string, close: string, short = false): string {
  return short
    ? `${fmtClock(open, true)}–${fmtClock(close, true)}`
    : `${fmtClock(open)} – ${fmtClock(close)}`;
}

/** Calendar year in the Philippines (footer copyright). */
export function phYear(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-PH', { timeZone: 'Asia/Manila', year: 'numeric' }).format(now);
}
