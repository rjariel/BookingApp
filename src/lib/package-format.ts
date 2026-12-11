/**
 * Package display formatters shared by `/book` and the public website, so both
 * pages show prices and durations identically ("₱1,149", "1 hr"). Pure and
 * client-safe (the booking form is a Client Component).
 */

export const peso = (n: number) =>
  `₱${n.toLocaleString('en-PH', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

/** A package's details as single-line parts (blank lines and stray spaces dropped). */
export function detailLines(details: string | null): string[] {
  return (details ?? '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
}

export function durationText(min: number): string {
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h} hr ${m} min` : `${h} hr${h > 1 ? 's' : ''}`;
}

/**
 * Packages shorter than this aren't counted in the website's "Sessions start
 * from" stat. It keeps out Basic (10 min, ID photos), which isn't a self-shoot
 * session, while it stays bookable on `/book` and listed on the home page.
 */
export const HERO_MIN_SESSION_MIN = 30;

/** The hero's "from ₱X" and "{N} min" stats, or null when no package qualifies. */
export function heroFromStats(
  packages: ReadonlyArray<{ price: string; durationMin: number }>,
): { fromPrice: string; fromDuration: string } | null {
  const sessions = packages.filter((p) => p.durationMin >= HERO_MIN_SESSION_MIN);
  if (sessions.length === 0) return null;
  const minPrice = Math.min(...sessions.map((p) => parseFloat(p.price)));
  const minDuration = Math.min(...sessions.map((p) => p.durationMin));
  return { fromPrice: peso(minPrice), fromDuration: durationText(minDuration) };
}
