import { describe, expect, it } from 'vitest';
import {
  type AddonLine,
  addonsPaidAfterEdit,
  calcBookingTotal,
  overpaidAmount,
  overpaymentNoteLine,
  paymentStatusFor,
  rebookingDeposit,
} from './pricing';

describe('calcBookingTotal', () => {
  it('returns the package price when there are no add-ons', () => {
    expect(calcBookingTotal(1500)).toBe(1500);
  });

  it('adds priced add-on lines (unitPrice × qty)', () => {
    const addons: AddonLine[] = [
      { unitPrice: 200, qty: 2 }, // extra prints
      { unitPrice: 350, qty: 1 }, // 5R frame
    ];
    expect(calcBookingTotal(1500, addons)).toBe(2250);
  });

  it('rounds to 2 decimal places', () => {
    expect(calcBookingTotal(0.1, [{ unitPrice: 0.2, qty: 1 }])).toBe(0.3);
  });
});

describe('paymentStatusFor', () => {
  it('is unpaid at zero', () => {
    expect(paymentStatusFor(2250, 0)).toBe('unpaid');
  });

  it('is partial below the total', () => {
    expect(paymentStatusFor(2250, 1000)).toBe('partial');
  });

  it('is paid at or above the total', () => {
    expect(paymentStatusFor(2250, 2250)).toBe('paid');
    expect(paymentStatusFor(2250, 3000)).toBe('paid');
  });
});

describe('rebookingDeposit', () => {
  it('is half the original package price', () => {
    expect(rebookingDeposit(2000)).toBe(1000);
  });

  it('rounds to 2 decimal places', () => {
    expect(rebookingDeposit(999)).toBe(499.5);
  });
});

describe('overpaidAmount', () => {
  it('returns the extra when more than the total was paid', () => {
    expect(overpaidAmount(149, 150)).toBe(1);
    expect(overpaidAmount(149, 1490)).toBe(1341);
  });

  it('returns 0 for exact, partial and unpaid amounts', () => {
    expect(overpaidAmount(149, 149)).toBe(0);
    expect(overpaidAmount(149, 100)).toBe(0);
    expect(overpaidAmount(149, 0)).toBe(0);
  });

  it('ignores float noise under a centavo', () => {
    expect(overpaidAmount(0.3, 0.1 + 0.2)).toBe(0);
    expect(overpaidAmount(149, 149.004)).toBe(0);
  });
});

describe('overpaymentNoteLine', () => {
  it('formats the amount and trims the reason', () => {
    expect(overpaymentNoteLine(1, '  Customer said keep the change ')).toBe(
      'Overpaid ₱1.00: Customer said keep the change',
    );
  });
});

describe('addonsPaidAfterEdit', () => {
  it('keeps the payment when the total is unchanged or grows', () => {
    expect(addonsPaidAfterEdit(100, 100, 100)).toBe(100);
    expect(addonsPaidAfterEdit(50, 100, 200)).toBe(50);
  });

  it('takes off payment for removed add-ons', () => {
    expect(addonsPaidAfterEdit(100, 100, 50)).toBe(50);
    expect(addonsPaidAfterEdit(100, 100, 0)).toBe(0);
  });

  it('keeps a confirmed overpayment', () => {
    expect(addonsPaidAfterEdit(149, 100, 100)).toBe(149);
    expect(addonsPaidAfterEdit(149, 100, 150)).toBe(149);
    expect(addonsPaidAfterEdit(149, 100, 50)).toBe(99);
    expect(addonsPaidAfterEdit(149, 100, 0)).toBe(49);
  });
});
