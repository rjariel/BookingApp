/**
 * Pure rules for the public booking form (`/book`). No DB, no side effects.
 */

/** How far ahead a client can book, in days (today counts as day 0). */
export const BOOKING_DAYS_AHEAD = 60;
/** Clients can't book a start time sooner than this from now. */
export const BOOKING_LEAD_MIN = 60;
/** Offered start times fall on this grid from the opening time. */
export const BOOKING_STEP_MIN = 30;
/** Where clients send their GCash payment screenshot (receipt upload is off for now). */
export const STUDIO_FACEBOOK_URL = 'https://www.facebook.com/thestudioselfshoot/';
/** True for the mode paid in person at the studio (no screenshot to send). */
export function paysAtStudio(modeName: string): boolean {
  return modeName.trim().toLowerCase() === 'cash';
}

/**
 * Order the payment modes offered on `/book`: GCash first (most clients use it),
 * then Cash, then the rest by name.
 */
export function orderPaymentModes<T extends { name: string }>(modes: T[]): T[] {
  const rank = (name: string) => {
    const n = name.trim().toLowerCase();
    return n === 'gcash' ? 0 : n === 'cash' ? 1 : 2;
  };
  return [...modes].sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name));
}

/**
 * Added to an online booking's notes when no receipt was uploaded, so staff
 * know where the payment proof will come from.
 */
export function onlineBookingNote(modeName: string): string {
  return paysAtStudio(modeName)
    ? `Online booking: will pay ${modeName.trim()} at the studio.`
    : `Online booking: ${modeName.trim()} payment screenshot to be sent on the studio Facebook page (no receipt uploaded).`;
}
/** Online requests allowed per IP address per hour (spam guard). */
export const BOOKING_REQUESTS_PER_HOUR = 5;

/**
 * Largest receipt data URL accepted, in characters. The browser shrinks the
 * photo to a ~1280px JPEG first (usually 100–400 KB); this cap keeps the whole
 * form well under the 1 MB Server Action body limit.
 */
export const RECEIPT_MAX_CHARS = 900_000;

const RECEIPT_PREFIX = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

export type ReceiptCheck = { ok: true } | { ok: false; error: string };

/** Checks the uploaded receipt is a JPEG/PNG/WebP data URL of a sane size. */
export function checkReceiptDataUrl(value: string): ReceiptCheck {
  if (!value) return { ok: false, error: 'Upload a photo or screenshot of your GCash receipt.' };
  if (value.length > RECEIPT_MAX_CHARS) {
    return { ok: false, error: 'That image is too large. Try a screenshot instead of a photo.' };
  }
  if (!RECEIPT_PREFIX.test(value)) {
    return { ok: false, error: 'The receipt must be an image (JPG, PNG or WebP).' };
  }
  return { ok: true };
}

/**
 * Philippine mobile number to `09XXXXXXXXX`, or null if it isn't one.
 * Accepts `09…`, `9…`, `+639…`, `639…`, with spaces or dashes.
 */
export function normalizePhMobile(input: string): string | null {
  const digits = input.replace(/[\s\-().]/g, '').replace(/^\+/, '');
  let local: string;
  if (/^639\d{9}$/.test(digits)) local = `0${digits.slice(2)}`;
  else if (/^09\d{9}$/.test(digits)) local = digits;
  else if (/^9\d{9}$/.test(digits)) local = `0${digits}`;
  else return null;
  return local;
}

/** Last day ("YYYY-MM-DD", PH) a client may pick, counting from `today`. */
export function lastBookableDate(today: string, daysAhead = BOOKING_DAYS_AHEAD): string {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + daysAhead);
  return d.toISOString().slice(0, 10);
}

/** True when `date` ("YYYY-MM-DD") is today or later and within the booking window. */
export function isBookableDate(date: string, today: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) return false;
  return date >= today && date <= lastBookableDate(today);
}
