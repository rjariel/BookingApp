import { describe, expect, it } from 'vitest';
import { fmt, fmtExpenses, fmtSigned } from './shared';

describe('fmt', () => {
  it('formats pesos with two decimals', () => {
    expect(fmt(1329)).toBe('₱1,329.00');
    expect(fmt(0)).toBe('₱0.00');
  });

  it('puts the minus before the peso sign', () => {
    expect(fmt(-352)).toBe('−₱352.00');
    expect(fmt(-1020.5)).toBe('−₱1,020.50');
  });

  it('shows rounding noise and −0 as ₱0.00', () => {
    expect(fmt(-0)).toBe('₱0.00');
    expect(fmt(-0.001)).toBe('₱0.00');
  });

  it('keeps the expense and signed formats unchanged', () => {
    expect(fmtExpenses(500)).toBe('−₱500.00');
    expect(fmtSigned(1020)).toBe('+₱1,020.00');
    expect(fmtSigned(-899)).toBe('−₱899.00');
  });
});
