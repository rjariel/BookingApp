import { describe, expect, it } from 'vitest';
import {
  AUDIT_CONFIRM_KEY,
  diffCashEdit,
  isStaleRequest,
  normalizeAmount,
  normalizeText,
} from './cash-edits';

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

describe('expense edits', () => {
  const saved = {
    date: '2026-12-10',
    amount: '450.00',
    expenseTypeId: 'type-supplies',
    paymentModeId: null,
    description: 'Printer ink',
  };

  it('diffs category, payment method and description', () => {
    const asked = { ...saved, expenseTypeId: 'type-equipment', paymentModeId: 'mode-cash' };
    expect(diffCashEdit('expense', saved, asked)).toEqual([
      { field: 'expenseTypeId', from: 'type-supplies', to: 'type-equipment' },
      { field: 'paymentModeId', from: null, to: 'mode-cash' },
    ]);
  });
});

describe('isStaleRequest', () => {
  const asked = { date: '2026-12-10', amount: '500.00', reason: 'Bank deposit', notes: null };

  it('is fresh while the entry still matches what was asked against', () => {
    expect(isStaleRequest('cash_withdrawal', { ...asked }, asked)).toBe(false);
  });

  it('is stale once the entry changed after the request', () => {
    expect(isStaleRequest('cash_withdrawal', { ...asked, amount: '550.00' }, asked)).toBe(true);
  });

  it('ignores fields the kind cannot edit', () => {
    const eod = { date: '2026-12-10', amount: '3880.00', notes: null };
    expect(isStaleRequest('cash_report', { ...eod, date: '2026-12-11' }, eod)).toBe(false);
  });
});

describe('Audit EOD confirm flag', () => {
  const saved = { date: '2026-12-15', amount: '5000.00', notes: null };
  it('is not a changed field and never makes a request stale', () => {
    const asked = { ...saved, [AUDIT_CONFIRM_KEY]: 'true' };
    expect(diffCashEdit('cash_report', saved, asked)).toEqual([]);
    expect(isStaleRequest('cash_report', saved, asked)).toBe(false);
  });
  it('shows only the amount when the correction changes it', () => {
    const asked = { ...saved, amount: '5100.00', [AUDIT_CONFIRM_KEY]: 'true' };
    expect(diffCashEdit('cash_report', saved, asked)).toEqual([
      { field: 'amount', from: '5000.00', to: '5100.00' },
    ]);
  });
});
