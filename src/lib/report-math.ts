/**
 * Pure helpers for the monthly report: no I/O, unit-tested in
 * report-math.test.ts.
 */

/** Round to centavos; −0 and float noise become 0. */
export function round2(n: number): number {
  const r = Math.round((n + Number.EPSILON) * 100) / 100;
  return r === 0 ? 0 : r;
}

/**
 * First day of the month and of the next one, as PH calendar dates
 * ("YYYY-MM-DD"). Compare with `>= start` and `< end` against `date` columns
 * (`expenses.spent_on`) or PH-day expressions. Pure string arithmetic, so the
 * server's own time zone can't shift the month.
 */
export function monthDayBounds(year: number, month: number): { start: string; end: string } {
  const next = month === 12 ? { y: year + 1, m: 1 } : { y: year, m: month + 1 };
  return {
    start: `${year}-${String(month).padStart(2, '0')}-01`,
    end: `${next.y}-${String(next.m).padStart(2, '0')}-01`,
  };
}

/**
 * Net profit for the month = sales − expenses, on the same basis as the daily
 * table on the Reports page and the Audit page: expenses by their spent-on
 * date (salary payments are expenses already), and withdrawals and staff
 * advances left out because they move drawer cash but aren't expenses.
 */
export function monthNet(income: number, expenses: number): number {
  return round2(income - expenses);
}
