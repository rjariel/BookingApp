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
