import { describe, expect, it } from 'vitest';
import {
  type AuditDayFigures,
  auditDayStatus,
  isFullyAccounted,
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
