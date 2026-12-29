import { describe, expect, it } from 'vitest';
import { monthDayBounds, monthNet, round2 } from './report-math';

describe('monthDayBounds', () => {
  it('spans the month as PH calendar dates', () => {
    expect(monthDayBounds(2026, 9)).toEqual({ start: '2026-09-01', end: '2026-10-01' });
  });

  it('rolls December into January of the next year', () => {
    expect(monthDayBounds(2026, 12)).toEqual({ start: '2026-12-01', end: '2027-01-01' });
  });

  it("doesn't depend on the server's time zone", () => {
    const tz = process.env.TZ;
    for (const zone of ['UTC', 'Asia/Manila', 'America/Los_Angeles']) {
      process.env.TZ = zone;
      expect(monthDayBounds(2026, 1)).toEqual({ start: '2026-01-01', end: '2026-02-01' });
    }
    process.env.TZ = tz;
  });

  it('puts an expense spent on the last day in that month, not the next', () => {
    const { start, end } = monthDayBounds(2026, 9);
    const inMonth = (d: string) => d >= start && d < end;
    expect(inMonth('2026-09-30')).toBe(true);
    expect(inMonth('2026-10-01')).toBe(false);
    expect(inMonth('2026-08-31')).toBe(false);
  });
});

describe('monthNet', () => {
  it('is sales minus expenses', () => {
    // October 2026 on the staging copy: ₱84,735 sales, ₱38,491 spent.
    expect(monthNet(84735, 38491)).toBe(46244);
  });

  it('keeps centavos exact where floats would drift', () => {
    expect(monthNet(86586.99, 22022)).toBe(64564.99);
    expect(monthNet(0.3, 0.1)).toBe(0.2);
  });

  it('can be negative', () => {
    expect(monthNet(1000, 1500.5)).toBe(-500.5);
  });
});

describe('round2', () => {
  it('turns −0 and sub-centavo noise into 0', () => {
    expect(Object.is(round2(-0), 0)).toBe(true);
    expect(round2(0.1 + 0.2 - 0.3)).toBe(0);
  });
});
