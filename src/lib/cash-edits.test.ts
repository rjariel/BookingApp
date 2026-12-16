import { describe, expect, it } from 'vitest';
import {
  changedValues,
  diffCashEdit,
  isPaymentEdit,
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

describe('changedValues', () => {
  const expense = {
    date: '2026-12-15',
    amount: '500.00',
    expenseTypeId: 'salary',
    paymentModeId: 'cash',
    description: 'Salary',
  };

  it('a description fix writes only the description, never the amount', () => {
    const after = { ...expense, description: 'Joel Salary' };
    expect(changedValues('expense', expense, after)).toEqual({ description: 'Joel Salary' });
  });

  it('an EOD notes fix leaves the amount alone', () => {
    const before = { date: '2026-12-15', amount: '5278.00', notes: null };
    expect(changedValues('cash_report', before, { ...before, notes: 'recount' })).toEqual({
      notes: 'recount',
    });
  });

  it('writes only the fields that changed, with their new values', () => {
    const after = { ...expense, amount: '450.00', paymentModeId: null };
    expect(changedValues('expense', expense, after)).toEqual({
      amount: '450.00',
      paymentModeId: null,
    });
  });

  it('writes nothing when nothing changed, and ignores keys that are not fields', () => {
    expect(changedValues('expense', expense, { ...expense, auditConfirm: 'true' })).toEqual({});
  });
});

describe('isPaymentEdit (booking payments)', () => {
  it('a higher amount is a new payment, whatever the method', () => {
    expect(isPaymentEdit({ amount: 500, modeId: 'cash' }, { amount: 800, modeId: 'gcash' })).toBe(
      false,
    );
    expect(isPaymentEdit({ amount: 0, modeId: null }, { amount: 500, modeId: 'cash' })).toBe(false);
  });
  it('lowering the amount paid is an edit', () => {
    expect(isPaymentEdit({ amount: 500, modeId: 'cash' }, { amount: 499, modeId: 'cash' })).toBe(
      true,
    );
    expect(isPaymentEdit({ amount: 500, modeId: 'cash' }, { amount: 0, modeId: null })).toBe(true);
  });
  it('same amount, different method on money already paid is an edit', () => {
    expect(isPaymentEdit({ amount: 500, modeId: 'cash' }, { amount: 500, modeId: 'gcash' })).toBe(
      true,
    );
    expect(isPaymentEdit({ amount: 500, modeId: 'cash' }, { amount: 500, modeId: 'cash' })).toBe(
      false,
    );
    expect(isPaymentEdit({ amount: 0, modeId: null }, { amount: 0, modeId: 'cash' })).toBe(false);
  });
  it('ignores float noise below a centavo', () => {
    expect(
      isPaymentEdit({ amount: 0.1 + 0.2, modeId: 'cash' }, { amount: 0.3, modeId: 'cash' }),
    ).toBe(false);
  });
});

describe('booking_payment requests', () => {
  const before = {
    date: '2026-12-10',
    packagePaid: '500.00',
    packageModeId: 'cash',
    addonsPaid: '0.00',
    addonsModeId: null,
  };
  it('diffs the payment fields and ignores the paidOn key', () => {
    const after = { ...before, packageModeId: 'gcash', paidOn: '2026-12-10' };
    expect(diffCashEdit('booking_payment', before, after)).toEqual([
      { field: 'packageModeId', from: 'cash', to: 'gcash' },
    ]);
  });
  it('a payment recorded after the request makes it stale', () => {
    expect(
      isStaleRequest(
        'booking_payment',
        { ...before, addonsPaid: '100.00', addonsModeId: 'cash' },
        before,
      ),
    ).toBe(true);
  });
});
