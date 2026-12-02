import { describe, expect, it } from 'vitest';
import {
  type AuditDayFigures,
  auditDayStatus,
  checkOpeningCash,
  EMPTY_CASH_FLOWS,
  expectedClosingCash,
  isFullyAccounted,
  isOpeningCashTracked,
  type MonthCashFlows,
  netCashChange,
  summarizeAuditDays,
} from './audit';

const TODAY = '2026-12-10';
const day = (date: string, income: number, expenses: number, reported: number | null) =>
  ({ date, income, expenses, reported }) satisfies AuditDayFigures;

describe('auditDayStatus', () => {
  it('is ok when the report matches income', () => {
    expect(auditDayStatus(day('2026-12-01', 1000, 200, 1000), TODAY)).toBe('ok');
  });

  it('is flagged when the report differs from income', () => {
    expect(auditDayStatus(day('2026-12-01', 1000, 0, 900), TODAY)).toBe('flagged');
    expect(auditDayStatus(day('2026-12-01', 1000, 0, 1100), TODAY)).toBe('flagged');
  });

  it('ignores sub-centavo float noise', () => {
    expect(auditDayStatus(day('2026-12-01', 0.1 + 0.2, 0, 0.3), TODAY)).toBe('ok');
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
    day('2026-12-02', 500, 0, 400), // flagged −100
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
    expect(s.reported).toBe(1400);
    expect(s.variance).toBe(-100); // the missing day doesn't inflate it
  });

  it('counts each status', () => {
    const s = summarizeAuditDays(days, TODAY);
    expect(s.counts).toEqual({ ok: 1, flagged: 1, missing: 1, pending: 0, idle: 1, upcoming: 0 });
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
