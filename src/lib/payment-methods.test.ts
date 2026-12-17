import { describe, expect, it } from 'vitest';
import {
  bucketModeAfter,
  encodeMethodPayments,
  isMethodOnlyEdit,
  type MethodPayment,
  methodChangeError,
  methodPayments,
} from './payment-methods';

const pay = (id: string, amount: number, modeId: string | null): MethodPayment => ({
  id,
  bucket: 'package',
  date: '2026-12-17',
  amount,
  modeId,
});

describe('methodChangeError', () => {
  it('allows one part, or several', () => {
    expect(methodChangeError([pay('a', 200, 'cash')], 'gcash')).toBeNull();
    expect(methodChangeError([pay('a', 200, 'cash'), pay('b', 749, 'cash')], 'gcash')).toBeNull();
    expect(methodChangeError([pay('a', 200, null)], 'cash')).toBeNull();
  });
  it('refuses none, one that already has the method, or only a correction', () => {
    expect(methodChangeError([], 'gcash')).toMatch(/at least one/);
    expect(methodChangeError([pay('a', 200, 'gcash')], 'gcash')).toMatch(/already/);
    expect(methodChangeError([pay('a', -499, 'cash')], 'gcash')).toMatch(/correction/);
    expect(methodChangeError([pay('a', 699, 'cash'), pay('b', -499, 'cash')], 'gcash')).toBeNull();
  });
});

describe('bucketModeAfter', () => {
  it('keeps the method while a payment still has it', () => {
    expect(bucketModeAfter([{ modeId: 'cash' }, { modeId: 'gcash' }], 'cash', 'gcash')).toBe(
      'cash',
    );
  });
  it('moves to the new method when none has the old one', () => {
    expect(bucketModeAfter([{ modeId: 'gcash' }], 'cash', 'gcash')).toBe('gcash');
    expect(bucketModeAfter([{ modeId: 'gcash' }], null, 'gcash')).toBe('gcash');
  });
});

describe('request values', () => {
  it('round-trips the chosen payments; other requests have none', () => {
    const rows = [pay('a', 200, 'cash')];
    expect(methodPayments({ paymentMethods: encodeMethodPayments(rows) })).toEqual(rows);
    expect(methodPayments({ packagePaid: '200.00' })).toBeNull();
  });
});

describe('isMethodOnlyEdit', () => {
  it('only when a paid amount stays the same and the method changes', () => {
    expect(isMethodOnlyEdit({ amount: 949, modeId: 'c' }, { amount: 949, modeId: 'g' })).toBe(true);
    expect(isMethodOnlyEdit({ amount: 949, modeId: 'c' }, { amount: 900, modeId: 'g' })).toBe(
      false,
    );
    expect(isMethodOnlyEdit({ amount: 0, modeId: null }, { amount: 0, modeId: null })).toBe(false);
  });
});
