import { describe, expect, it } from 'vitest';
import { diffCashEdit, normalizeAmount, normalizeText } from './cash-edits';

describe('normalizeAmount', () => {
  it('gives saved and typed amounts the same shape', () => {
    expect(normalizeAmount('1000')).toBe('1000.00');
    expect(normalizeAmount(1000)).toBe('1000.00');
    expect(normalizeAmount('1000.50')).toBe('1000.50');
    expect(normalizeAmount(0)).toBe('0.00');
  });
});

describe('normalizeText', () => {
  it('stores blank text as null and trims the rest', () => {
    expect(normalizeText('')).toBeNull();
    expect(normalizeText('   ')).toBeNull();
    expect(normalizeText(undefined)).toBeNull();
    expect(normalizeText(' walk-in prints ')).toBe('walk-in prints');
  });
});

describe('diffCashEdit', () => {
  it('lists only the fields that changed, in display order', () => {
    const before = { date: '2026-12-14', amount: '500.00', source: 'Ana - Solo', notes: null };
    const after = { date: '2026-12-13', amount: '500.00', source: 'Ana - Solo', notes: 'typo' };
    expect(diffCashEdit('cash_income', before, after)).toEqual([
      { field: 'date', from: '2026-12-14', to: '2026-12-13' },
      { field: 'notes', from: null, to: 'typo' },
    ]);
  });

  it('is empty when nothing changed', () => {
    const values = { amount: '1798.00', notes: null };
    expect(diffCashEdit('cash_report', values, { ...values })).toEqual([]);
  });

  it('ignores fields that kind cannot edit', () => {
    const before = { amount: '100.00', notes: null, date: '2026-12-01' };
    const after = { amount: '100.00', notes: null, date: '2026-12-02' };
    expect(diffCashEdit('cash_report', before, after)).toEqual([]);
  });
});
