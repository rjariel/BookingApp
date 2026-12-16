import { phDateStr, validDateParam } from '@/lib/timezone';

/** "YYYY-MM-DD" plus `n` calendar days. */
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/**
 * The Finance date range from `?from=&to=`: defaults to this month so far
 * (PH time), and swaps the ends if they're entered backwards.
 */
export function financeRange(params: { from?: string; to?: string }): {
  from: string;
  to: string;
} {
  const today = phDateStr();
  let from = validDateParam(params.from) ?? `${today.slice(0, 7)}-01`;
  let to = validDateParam(params.to) ?? today;
  if (from > to) [from, to] = [to, from];
  return { from, to };
}
