import { describe, expect, it } from 'vitest';
import {
  type AuditDayFigures,
  auditDayStatus,
  checkOpeningCash,
  EMPTY_CASH_FLOWS,
  expectedClosingCash,
  expectedDrawerCash,
  isFullyAccounted,
  isOpeningCashTracked,
  type MonthCashFlows,
  netCashChange,
  salesCountedOn,
  summarizeAuditDays,
  withoutVariance,
} from './audit';

const TODAY = '2026-12-10';
// `variance` defaults to a match (0) when a report was filed.
const day = (
  date: string,
  income: number,
  expenses: number,
  reported: number | null,
  variance: number | null = reported === null ? null : 0,
) => ({ date, income, expenses, reported, variance }) satisfies AuditDayFigures;

describe('auditDayStatus', () => {
  it('is ok when the report matches expected drawer cash', () => {
    // Income (incl. GCash) can differ from the count; only the variance matters.
    expect(auditDayStatus(day('2026-12-01', 1000, 200, 675, 0), TODAY)).toBe('ok');
  });

  it('is flagged when the report differs from expected drawer cash', () => {
    expect(auditDayStatus(day('2026-12-01', 1000, 0, 900, -100), TODAY)).toBe('flagged');
    expect(auditDayStatus(day('2026-12-01', 1000, 0, 1100, 100), TODAY)).toBe('flagged');
  });

  it('ignores sub-centavo float noise', () => {
    expect(auditDayStatus(day('2026-12-01', 500, 0, 500, 0.001), TODAY)).toBe('ok');
  });

  it('is unverified when a report has nothing to be checked against', () => {
    expect(auditDayStatus(day('2026-12-01', 1000, 0, 900, null), TODAY)).toBe('unverified');
  });

  it('is missing for a past day with activity but no report', () => {
    expect(auditDayStatus(day('2026-12-01', 1000, 0, null), TODAY)).toBe('missing');
    expect(auditDayStatus(day('2026-12-01', 0, 500, null), TODAY)).toBe('missing');
  });

  it('is idle for a past day with no activity and no report', () => {
    expect(auditDayStatus(day('2026-12-01', 0, 0, null), TODAY)).toBe('idle');
  });

  it('is pending for today with no report yet', () => {
    expect(auditDayStatus(day(TODAY, 1000, 0, null), TODAY)).toBe('pending');
  });

  it('is upcoming for a future day', () => {
    expect(auditDayStatus(day('2026-12-11', 0, 0, null), TODAY)).toBe('upcoming');
  });
});

describe('summarizeAuditDays', () => {
  const days = [
    day('2026-12-01', 1000, 200, 1000), // ok
    day('2026-12-02', 500, 0, 400, -100), // flagged −100
    day('2026-12-03', 800, 100, null), // missing
    day('2026-12-04', 0, 0, null), // idle
  ];

  it('totals income, expenses and net sales across every day', () => {
    const s = summarizeAuditDays(days, TODAY);
    expect(s.income).toBe(2300);
    expect(s.expenses).toBe(300);
    expect(s.net).toBe(2000);
  });

  it('computes variance only over days that have a report', () => {
    const s = summarizeAuditDays(days, TODAY);
    expect(s.lastReported).toEqual({ date: '2026-12-02', amount: 400 });
    expect(s.variance).toBe(-100); // the missing day doesn't inflate it
  });

  it('counts each status', () => {
    const s = summarizeAuditDays(days, TODAY);
    expect(s.counts).toEqual({
      ok: 1,
      flagged: 1,
      unverified: 0,
      missing: 1,
      pending: 0,
      idle: 1,
      upcoming: 0,
    });
    expect(isFullyAccounted(s)).toBe(false);
  });

  it('is fully accounted when every active day reports a matching EOD', () => {
    const s = summarizeAuditDays(
      [day('2026-12-01', 1000, 0, 1000), day('2026-12-02', 0, 0, null)],
      TODAY,
    );
    expect(isFullyAccounted(s)).toBe(true);
  });
});

describe('expectedDrawerCash', () => {
  // Dec 1–3 2026 from the studio's cashflow sheet: opening 677, ₱500 salary
  // paid from the drawer each day.
  it('reproduces the sheet: start + cash in − cash out, chained on reported EOD', () => {
    const days = [
      { date: '2026-12-01', netCash: 498 - 500, reported: 675 },
      { date: '2026-12-02', netCash: 149 - 500, reported: 324 },
      { date: '2026-12-03', netCash: 1_247 - 500, reported: 1_071 },
    ];
    expect(expectedDrawerCash(days, 677)).toEqual([
      { start: 677, expected: 675 },
      { start: 675, expected: 324 },
      { start: 324, expected: 1_071 },
    ]);
  });

  it('starts each day from the previous report, so one bad count flags one day', () => {
    const days = [
      { date: '2026-12-01', netCash: 100, reported: 1_000 }, // expected 1_100 → short 100
      { date: '2026-12-02', netCash: 100, reported: 1_100 }, // from 1_000 → ok
    ];
    expect(expectedDrawerCash(days, 1_000).map((d) => d.expected)).toEqual([1_100, 1_100]);
  });

  it('carries the expected figure forward over a day with no report', () => {
    const days = [
      { date: '2026-12-01', netCash: 200, reported: null },
      { date: '2026-12-02', netCash: -50, reported: 1_150 },
    ];
    expect(expectedDrawerCash(days, 1_000)).toEqual([
      { start: 1_000, expected: 1_200 },
      { start: 1_200, expected: 1_150 },
    ]);
  });

  it('uses a counted opening cash on its day instead of the previous EOD', () => {
    const days = [
      { date: '2026-11-30', netCash: 0, reported: 700 },
      { date: '2026-12-01', netCash: -2, reported: 675 },
    ];
    const openings = new Map([['2026-12-01', 677]]);
    expect(expectedDrawerCash(days, 700, openings)[1]).toEqual({ start: 677, expected: 675 });
  });

  it('stays unknown until a report or opening count gives a starting point', () => {
    const days = [
      { date: '2026-12-01', netCash: 100, reported: null },
      { date: '2026-12-02', netCash: 100, reported: 500 },
      { date: '2026-12-03', netCash: 100, reported: 600 },
    ];
    expect(expectedDrawerCash(days, null).map((d) => d.expected)).toEqual([null, null, 600]);
  });
});

describe('physical cash', () => {
  const flows = {
    cashIn: 10_000,
    cashExpenses: 3_000,
    withdrawals: 2_000,
    advancesOut: 500,
    repayments: 200,
  } satisfies MonthCashFlows;

  it('nets cash in and repayments against expenses, withdrawals and advances', () => {
    expect(netCashChange(flows)).toBe(4_700);
  });

  it('expects opening + net change at month end', () => {
    expect(expectedClosingCash(5_000, flows)).toBe(9_700);
    expect(expectedClosingCash(null, flows)).toBeNull();
  });

  it('matches when the new count equals what the records expect', () => {
    expect(checkOpeningCash(9_700, 5_000, flows)).toEqual({
      status: 'match',
      expected: 9_700,
      difference: 0,
    });
  });

  it('flags missing cash as short', () => {
    expect(checkOpeningCash(9_200, 5_000, flows)).toEqual({
      status: 'short',
      expected: 9_700,
      difference: -500,
    });
  });

  it('flags unexplained extra cash as over', () => {
    expect(checkOpeningCash(10_000, 5_000, flows)).toMatchObject({
      status: 'over',
      difference: 300,
    });
  });

  it('cannot verify without a previous count, or before counting', () => {
    expect(checkOpeningCash(9_700, null, flows)).toEqual({ status: 'no-baseline' });
    expect(checkOpeningCash(null, 5_000, flows)).toEqual({ status: 'not-set' });
  });

  it('treats an empty month as no change', () => {
    expect(netCashChange(EMPTY_CASH_FLOWS)).toBe(0);
  });
});

describe('isOpeningCashTracked', () => {
  it('starts with December 2026 and leaves earlier months alone', () => {
    expect(isOpeningCashTracked('2026-11')).toBe(false);
    expect(isOpeningCashTracked('2026-12')).toBe(true);
    expect(isOpeningCashTracked('2027-01')).toBe(true);
  });
});

describe('salesCountedOn', () => {
  const D = '2026-12-10';
  it('holds an advance payment until the session day', () => {
    expect(salesCountedOn({ amount: 899, paidBefore: 0, sessionDate: '2026-12-12' }, D)).toBe(0);
  });
  it('counts everything paid up to the session on the session day', () => {
    expect(salesCountedOn({ amount: 200, paidBefore: 699, sessionDate: D }, D)).toBe(899);
  });
  it('counts a session fully paid in advance on its day', () => {
    expect(salesCountedOn({ amount: 0, paidBefore: 899, sessionDate: D }, D)).toBe(899);
  });
  it('counts a walk-in paid on the day as usual', () => {
    expect(salesCountedOn({ amount: 499, paidBefore: 0, sessionDate: D }, D)).toBe(499);
  });
  it('counts a payment made after the session on the day it was paid', () => {
    expect(salesCountedOn({ amount: 150, paidBefore: 749, sessionDate: '2026-12-08' }, D)).toBe(
      150,
    );
  });
});

describe('auditDayStatus with money received but no sales', () => {
  it('is missing when an advance came in and no EOD was filed', () => {
    expect(
      auditDayStatus(
        {
          date: '2026-12-09',
          income: 0,
          received: 899,
          expenses: 0,
          reported: null,
          variance: null,
        },
        TODAY,
      ),
    ).toBe('missing');
  });
});

describe('withoutVariance (staff blind count)', () => {
  const T = '2026-12-16';
  const base = { date: '2026-12-10', income: 100, expenses: 0, reported: 500 };

  it('drops the amount but keeps the status', () => {
    const off = withoutVariance({ ...base, variance: -3 });
    expect(off.variance).toBeNull();
    expect(off.mismatch).toBe(true);
    expect(auditDayStatus(off, T)).toBe('flagged');

    const ok = withoutVariance({ ...base, variance: 0 });
    expect(ok.variance).toBeNull();
    expect(auditDayStatus(ok, T)).toBe('ok');
  });

  it('leaves unverified and unreported days alone', () => {
    const d = { ...base, variance: null };
    expect(withoutVariance(d)).toBe(d);
    expect(auditDayStatus(d, T)).toBe('unverified');
  });

  it('hides the period total and leaves no number to work back from', () => {
    const days = [
      withoutVariance({ ...base, variance: -3 }),
      withoutVariance({ ...base, date: '2026-12-11', variance: 0 }),
    ];
    const s = summarizeAuditDays(days, T);
    expect(s.variance).toBeNull();
    expect(s.counts.flagged).toBe(1);
    expect(s.counts.ok).toBe(1);
    expect(JSON.stringify(days)).not.toMatch(/-3\b/);
  });

  it('admins still get the total', () => {
    const s = summarizeAuditDays([{ ...base, variance: -3 }], T);
    expect(s.variance).toBe(-3);
  });
});
