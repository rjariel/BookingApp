/**
 * Pure audit logic shared by the Audit page's daily, weekly and monthly views
 * (and the server code that builds them). No I/O — unit tested in audit.test.ts.
 *
 * "Accounted" means: every day that had money move (income or expenses) has an
 * end-of-day cash report, and that report matches the cash the records say
 * should be in the drawer.
 *
 * The EOD report is a count of the physical cash drawer, so it's checked
 * against expected drawer cash (see `expectedDrawerCash`), not against the
 * day's income: income includes GCash and other non-cash payments, and the
 * drawer also holds the cash it started the day with and loses cash expenses.
 */

/** Minimum peso difference treated as a real mismatch (guards float noise). */
export const VARIANCE_EPSILON = 0.01;

export interface AuditDayFigures {
  /** "YYYY-MM-DD" in PH time. */
  date: string;
  /** Sales counted that day (an advance payment counts on its session day). */
  income: number;
  /**
   * Money collected that day, every method. Differs from `income` when an
   * advance was paid for a later session or a session paid earlier took place.
   * A day with money in still needs an EOD report even if its sales are 0.
   */
  received?: number;
  expenses: number;
  /** Reported EOD cash, or null when no report was filed for the day. */
  reported: number | null;
  /**
   * Reported − expected drawer cash. Null when there's no report, or no
   * starting cash to work from (see `expectedDrawerCash`).
   */
  variance: number | null;
  /**
   * Set instead of `variance` when the viewer may not see the amount (staff
   * count the drawer blind): whether the count matched. The day's status is
   * the same either way.
   */
  mismatch?: boolean;
}

/**
 * Hide a day's peso variance from a viewer who counts the drawer blind,
 * keeping only whether it matched, so its status doesn't change.
 */
export function withoutVariance<T extends AuditDayFigures>(
  day: T,
): T & Pick<AuditDayFigures, 'mismatch'> {
  if (day.variance === null) return day;
  return { ...day, variance: null, mismatch: Math.abs(day.variance) >= VARIANCE_EPSILON };
}

/**
 * - `ok`         report filed and matches expected drawer cash
 * - `flagged`    report filed but doesn't match expected drawer cash
 * - `unverified` report filed, but there's no starting cash to check it
 *                against (no earlier EOD report or opening count)
 * - `missing`    a past day with sales, money received or expenses but no report
 * - `pending`    today, not reported yet (the day isn't over)
 * - `idle`       a past day with no activity and no report (e.g. closed)
 * - `upcoming`   a future day
 */
export type AuditDayStatus =
  | 'ok'
  | 'flagged'
  | 'unverified'
  | 'missing'
  | 'pending'
  | 'idle'
  | 'upcoming';

export function auditDayStatus(day: AuditDayFigures, today: string): AuditDayStatus {
  if (day.date > today) return 'upcoming';
  if (day.reported === null) {
    if (day.date === today) return 'pending';
    return day.income > 0 || (day.received ?? 0) > 0 || day.expenses > 0 ? 'missing' : 'idle';
  }
  if (day.variance === null) {
    if (day.mismatch !== undefined) return day.mismatch ? 'flagged' : 'ok';
    return 'unverified';
  }
  return Math.abs(day.variance) >= VARIANCE_EPSILON ? 'flagged' : 'ok';
}

/** One day's physical cash movement, in date order with no gaps. */
export interface DrawerDay {
  /** "YYYY-MM-DD" in PH time. */
  date: string;
  /**
   * Cash into the drawer minus cash out of it that day: cash booking
   * payments + advance repayments − cash expenses − withdrawals − advances.
   */
  netCash: number;
  /** Reported EOD drawer count, or null when no report was filed. */
  reported: number | null;
}

export interface DrawerExpectation {
  /** Cash the drawer should have held at the start of the day. */
  start: number | null;
  /** Cash the drawer should hold at the end of the day: start + netCash. */
  expected: number | null;
}

/**
 * Expected drawer cash for each day. A day starts with the previous day's
 * reported EOD count (each day is checked on its own, so one bad count
 * doesn't flag every day after it). Without a report, the previous day's
 * expected EOD carries forward. A counted opening cash replaces the start on
 * the day it's keyed to (the 1st of a month), since it's a physical count.
 *
 * `startCash` is the cash at the start of the first day (usually the last EOD
 * report before the range), or null when unknown; days stay null until a
 * report or an opening count gives a starting point.
 */
export function expectedDrawerCash(
  days: DrawerDay[],
  startCash: number | null,
  openings: ReadonlyMap<string, number> = new Map(),
): DrawerExpectation[] {
  let start = startCash;
  return days.map((d) => {
    const opening = openings.get(d.date);
    if (opening !== undefined) start = opening;
    const expected = start === null ? null : round2(start + d.netCash);
    const result = { start, expected };
    start = d.reported ?? expected;
    return result;
  });
}

export interface AuditSummary {
  income: number;
  expenses: number;
  /** Net sales: income − expenses. */
  net: number;
  /**
   * The period's latest EOD report (a drawer count). Counts aren't added
   * together: each one already includes the cash carried over from the day
   * before.
   */
  lastReported: { date: string; amount: number } | null;
  /**
   * Sum of each reported day's variance (reported − expected drawer cash),
   * so a missing report shows up as `missing` rather than inflating it.
   * Null when the amounts were hidden from the viewer (see `withoutVariance`);
   * `counts.flagged` still says whether any day was off.
   */
  variance: number | null;
  counts: Record<AuditDayStatus, number>;
}

export function summarizeAuditDays(days: AuditDayFigures[], today: string): AuditSummary {
  const counts: Record<AuditDayStatus, number> = {
    ok: 0,
    flagged: 0,
    unverified: 0,
    missing: 0,
    pending: 0,
    idle: 0,
    upcoming: 0,
  };
  let income = 0;
  let expenses = 0;
  let lastReported: AuditSummary['lastReported'] = null;
  let variance = 0;
  let hidden = false;

  for (const d of days) {
    income += d.income;
    expenses += d.expenses;
    if (d.reported !== null && (!lastReported || d.date > lastReported.date)) {
      lastReported = { date: d.date, amount: d.reported };
    }
    if (d.variance !== null) variance += d.variance;
    if (d.mismatch !== undefined) hidden = true;
    counts[auditDayStatus(d, today)] += 1;
  }

  return {
    income: round2(income),
    expenses: round2(expenses),
    net: round2(income - expenses),
    lastReported,
    variance: hidden ? null : round2(variance),
    counts,
  };
}

/** True when nothing in the period needs attention (no flags, no missing reports). */
export function isFullyAccounted(summary: AuditSummary): boolean {
  return summary.counts.flagged === 0 && summary.counts.missing === 0;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

// ── Physical cash in the studio ──────────────────────────────────────────

/**
 * Opening-cash tracking starts with this month ("YYYY-MM"). Earlier months
 * predate the feature: they're left as-is, aren't flagged as "not set", and
 * can't be given an opening count. The first tracked month is the baseline,
 * so its own count has nothing to be verified against.
 */
export const OPENING_CASH_START_MONTH = '2026-12';

/** Whether opening cash applies to the given month ("YYYY-MM"). */
export function isOpeningCashTracked(month: string): boolean {
  return month >= OPENING_CASH_START_MONTH;
}

/** Cash that physically entered or left the studio during a month. */
export interface MonthCashFlows {
  /** Booking payments made in cash (or with no method), from the payment ledger. */
  cashIn: number;
  /** Expenses paid in cash (or with no payment mode recorded). */
  cashExpenses: number;
  /** Cash withdrawals (e.g. owners taking cash out). */
  withdrawals: number;
  /** Staff cash advances paid out of the drawer. */
  advancesOut: number;
  /** Staff repayments of advances put back into the drawer. */
  repayments: number;
}

export const EMPTY_CASH_FLOWS: MonthCashFlows = {
  cashIn: 0,
  cashExpenses: 0,
  withdrawals: 0,
  advancesOut: 0,
  repayments: 0,
};

/** Net change in physical cash over the month (positive = more cash in the studio). */
export function netCashChange(f: MonthCashFlows): number {
  return round2(f.cashIn + f.repayments - f.cashExpenses - f.withdrawals - f.advancesOut);
}

/**
 * Cash that should be in the studio at the end of a month: the counted
 * opening cash plus the month's net cash movement. Null when the month has
 * no opening count to start from.
 */
export function expectedClosingCash(opening: number | null, f: MonthCashFlows): number | null {
  return opening === null ? null : round2(opening + netCashChange(f));
}

export type OpeningCheck =
  | { status: 'match'; expected: number; difference: 0 }
  | { status: 'over' | 'short'; expected: number; difference: number }
  /** No previous-month opening count, so there's nothing to verify against. */
  | { status: 'no-baseline' }
  /** This month's opening cash hasn't been counted yet. */
  | { status: 'not-set' };

/**
 * Verify a month's counted opening cash against what the previous month's
 * records say should be there (previous opening + previous month's net cash
 * movement). `difference` is counted − expected: positive means more cash
 * than the records explain, negative means cash is missing.
 */
export function checkOpeningCash(
  counted: number | null,
  previousOpening: number | null,
  previousFlows: MonthCashFlows,
): OpeningCheck {
  if (counted === null) return { status: 'not-set' };
  const expected = expectedClosingCash(previousOpening, previousFlows);
  if (expected === null) return { status: 'no-baseline' };
  const difference = round2(counted - expected);
  if (Math.abs(difference) < VARIANCE_EPSILON) return { status: 'match', expected, difference: 0 };
  return { status: difference > 0 ? 'over' : 'short', expected, difference };
}

// ── When a payment counts as sales ───────────────────────────────────────

/** One booking's line on a day: what was collected that day and before. */
export interface DaySalesLine {
  /** Collected for the booking that day (0 for a session paid in advance). */
  amount: number;
  /** Collected on earlier days. */
  paidBefore: number;
  /** Session date, "YYYY-MM-DD" (PH). */
  sessionDate: string;
}

/**
 * What a booking adds to a day's sales (Total paid). A payment counts on the
 * later of the day it was paid and the session day: money paid in advance
 * waits for the session, then counts in full that day together with anything
 * paid at the door; a payment after the session counts the day it's paid.
 * The cash drawer and GCash checks don't use this: they follow the day the
 * money came in.
 */
export function salesCountedOn(line: DaySalesLine, day: string): number {
  if (line.sessionDate > day) return 0;
  if (line.sessionDate === day) return round2(line.amount + line.paidBefore);
  return line.amount;
}
