/**
 * Pure audit logic shared by the Audit page's daily, weekly and monthly views
 * (and the server code that builds them). No I/O — unit tested in audit.test.ts.
 *
 * "Accounted" means: every day that had money move (income or expenses) has an
 * end-of-day cash report, and that report matches the income computed from
 * bookings.
 */

/** Minimum peso difference treated as a real mismatch (guards float noise). */
export const VARIANCE_EPSILON = 0.01;

export interface AuditDayFigures {
  /** "YYYY-MM-DD" in PH time. */
  date: string;
  income: number;
  expenses: number;
  /** Reported EOD cash, or null when no report was filed for the day. */
  reported: number | null;
}

/**
 * - `ok`       report filed and matches income
 * - `flagged`  report filed but doesn't match income
 * - `missing`  a past day with income/expenses but no report
 * - `pending`  today, not reported yet (the day isn't over)
 * - `idle`     a past day with no activity and no report (e.g. closed)
 * - `upcoming` a future day
 */
export type AuditDayStatus = 'ok' | 'flagged' | 'missing' | 'pending' | 'idle' | 'upcoming';

export function auditDayStatus(day: AuditDayFigures, today: string): AuditDayStatus {
  if (day.date > today) return 'upcoming';
  if (day.reported === null) {
    if (day.date === today) return 'pending';
    return day.income > 0 || day.expenses > 0 ? 'missing' : 'idle';
  }
  return Math.abs(day.reported - day.income) >= VARIANCE_EPSILON ? 'flagged' : 'ok';
}

export interface AuditSummary {
  income: number;
  expenses: number;
  /** Net sales: income − expenses. */
  net: number;
  /** Sum of reported EOD cash across days that have a report. */
  reported: number;
  /**
   * Reported − income, counted only over days that have a report, so a
   * missing report shows up as `missing` rather than inflating the variance.
   */
  variance: number;
  counts: Record<AuditDayStatus, number>;
}

export function summarizeAuditDays(days: AuditDayFigures[], today: string): AuditSummary {
  const counts: Record<AuditDayStatus, number> = {
    ok: 0,
    flagged: 0,
    missing: 0,
    pending: 0,
    idle: 0,
    upcoming: 0,
  };
  let income = 0;
  let expenses = 0;
  let reported = 0;
  let variance = 0;

  for (const d of days) {
    income += d.income;
    expenses += d.expenses;
    if (d.reported !== null) {
      reported += d.reported;
      variance += d.reported - d.income;
    }
    counts[auditDayStatus(d, today)] += 1;
  }

  return {
    income: round2(income),
    expenses: round2(expenses),
    net: round2(income - expenses),
    reported: round2(reported),
    variance: round2(variance),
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
  /** Cash Income log entries (manually recorded by whoever collected it). */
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
