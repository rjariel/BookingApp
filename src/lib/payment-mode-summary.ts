/**
 * Month totals per payment method, from the per-day tally the Reports page
 * already loads (`getDailyPaymentModeTally`). Money counts on the day it was
 * collected; corrections (negative rows) net out of the method they hit.
 */
export interface ModeDay {
  modes: Record<string, { count: number; amount: number }>;
}

export interface ModeSummaryRow {
  mode: string;
  /** Payments made with this method (corrections aren't counted as payments). */
  count: number;
  amount: number;
  /** Share of the month's total, 0–100; 0 when the total is 0. */
  share: number;
}

export interface ModeSummary {
  rows: ModeSummaryRow[];
  /** Cash: the "Cash" method, which also stands in for payments with no method. */
  cash: number;
  /** Every other method (GCash, BDO, BPI, …). */
  nonCash: number;
  total: number;
  count: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export const isCashMode = (mode: string) => mode.trim().toLowerCase() === 'cash';

export function summarizeModes(days: ModeDay[]): ModeSummary {
  const totals = new Map<string, { count: number; amount: number }>();
  for (const d of days) {
    for (const [mode, v] of Object.entries(d.modes)) {
      const t = totals.get(mode) ?? { count: 0, amount: 0 };
      t.count += v.count;
      t.amount += v.amount;
      totals.set(mode, t);
    }
  }

  let total = 0;
  let cash = 0;
  let count = 0;
  for (const [mode, t] of totals) {
    total += t.amount;
    count += t.count;
    if (isCashMode(mode)) cash += t.amount;
  }
  total = round2(total);
  cash = round2(cash);

  const rows = Array.from(totals, ([mode, t]) => ({
    mode,
    count: t.count,
    amount: round2(t.amount),
    share: total > 0 ? round2((t.amount / total) * 100) : 0,
  }))
    .filter((r) => r.count > 0 || Math.abs(r.amount) >= 0.005)
    .sort((a, b) => b.amount - a.amount || a.mode.localeCompare(b.mode));

  return { rows, cash, nonCash: round2(total - cash), total, count };
}
