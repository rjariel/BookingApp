import { describe, expect, it } from 'vitest';
import {
  type AddonLine,
  addonUnitPrice,
  calcBookingTotal,
  carriedPackageCredit,
  overpaidAmount,
  overpaymentNoteLine,
  packageDue,
  paymentStatusFor,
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

describe('rebooked bookings', () => {
  it('takes the package paid on the original off the total', () => {
    // ₱899 package paid in full before, ₱449.50 rescheduling fee now.
    expect(calcBookingTotal(899, [{ unitPrice: 449.5, qty: 1 }], 899)).toBe(449.5);
  });

  it('leaves the unpaid part of the package due', () => {
    expect(packageDue(899, 450)).toBe(449);
  });

  it('never makes the package cost less than zero', () => {
    expect(packageDue(699, 899)).toBe(0);
  });

  it('carries the package paid plus any earlier credit, capped at the price', () => {
    expect(carriedPackageCredit({ packagePrice: 899, packagePaid: 899, packageCredit: 0 })).toBe(
      899,
    );
    expect(carriedPackageCredit({ packagePrice: 899, packagePaid: 0, packageCredit: 899 })).toBe(
      899,
    );
    expect(carriedPackageCredit({ packagePrice: 899, packagePaid: 450, packageCredit: 0 })).toBe(
      450,
    );
    expect(carriedPackageCredit({ packagePrice: 899, packagePaid: 899, packageCredit: 899 })).toBe(
      899,
    );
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

describe('addonUnitPrice', () => {
  it('uses the fixed price when no percentage is set', () => {
    expect(addonUnitPrice({ price: '200.00', pricePercent: null }, 499)).toBe('200.00');
  });

  it('charges a percentage of the package price (rescheduling fee = 50%)', () => {
    expect(addonUnitPrice({ price: '0.00', pricePercent: '50.00' }, 499)).toBe('249.50');
    expect(addonUnitPrice({ price: '0.00', pricePercent: '50.00' }, 1149)).toBe('574.50');
  });

  it('rounds to centavos', () => {
    expect(addonUnitPrice({ price: '0.00', pricePercent: '50.00' }, 149.99)).toBe('75.00');
    expect(addonUnitPrice({ price: '0.00', pricePercent: '33.33' }, 100)).toBe('33.33');
  });

  it('ignores the fixed price when a percentage is set', () => {
    expect(addonUnitPrice({ price: '999.00', pricePercent: '50.00' }, 200)).toBe('100.00');
  });
});
