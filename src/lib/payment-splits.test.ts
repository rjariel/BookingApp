import { describe, expect, it } from 'vitest';
import { parsePaymentSplits, splitError, splitRows } from './payment-splits';

const GCASH = '11111111-1111-4111-8111-111111111111';
const CASH = '22222222-2222-4222-8222-222222222222';

describe('parsePaymentSplits', () => {
  it('treats a missing or empty field as no split', () => {
    expect(parsePaymentSplits(null)).toEqual({ ok: true, splits: [] });
    expect(parsePaymentSplits('')).toEqual({ ok: true, splits: [] });
    expect(parsePaymentSplits('[]')).toEqual({ ok: true, splits: [] });
  });

  it('reads and rounds amounts', () => {
    expect(parsePaymentSplits(JSON.stringify([{ modeId: CASH, amount: '100.004' }]))).toEqual({
      ok: true,
      splits: [{ modeId: CASH, amount: 100 }],
    });
  });

  it('rejects bad JSON, missing methods and non-positive amounts', () => {
    expect(parsePaymentSplits('{oops').ok).toBe(false);
    expect(parsePaymentSplits(JSON.stringify([{ modeId: '', amount: 5 }])).ok).toBe(false);
    expect(parsePaymentSplits(JSON.stringify([{ modeId: CASH, amount: 0 }])).ok).toBe(false);
    expect(parsePaymentSplits(JSON.stringify([{ modeId: CASH, amount: -5 }])).ok).toBe(false);
  });

  it('caps the number of splits', () => {
    const five = Array.from({ length: 5 }, () => ({ modeId: CASH, amount: 1 }));
    expect(parsePaymentSplits(JSON.stringify(five)).ok).toBe(false);
  });
});

describe('splitError', () => {
  it('allows no split at all', () => {
    expect(splitError([], 0)).toBeNull();
    expect(splitError([], -50)).toBeNull();
  });

  it('needs money being collected now', () => {
    expect(splitError([{ modeId: CASH, amount: 10 }], 0)).toMatch(/collected now/);
    expect(splitError([{ modeId: CASH, amount: 10 }], -20)).toMatch(/collected now/);
  });

  it('leaves something for the main method', () => {
    expect(splitError([{ modeId: CASH, amount: 100 }], 250)).toBeNull();
    expect(splitError([{ modeId: CASH, amount: 250 }], 250)).toMatch(/must be less/);
    expect(
      splitError(
        [
          { modeId: CASH, amount: 200 },
          { modeId: GCASH, amount: 60 },
        ],
        250,
      ),
    ).toMatch(/must be less/);
  });
});

describe('splitRows', () => {
  it('puts the rest on the main method', () => {
    expect(splitRows(250, GCASH, [{ modeId: CASH, amount: 100 }])).toEqual([
      { modeId: GCASH, amount: 150 },
      { modeId: CASH, amount: 100 },
    ]);
  });

  it('is one row without splits', () => {
    expect(splitRows(499, CASH, [])).toEqual([{ modeId: CASH, amount: 499 }]);
  });

  it('rounds the rest to the centavo', () => {
    expect(splitRows(0.3, GCASH, [{ modeId: CASH, amount: 0.1 }])[0]?.amount).toBe(0.2);
  });
});
