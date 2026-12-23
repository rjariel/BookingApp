import { describe, expect, it } from 'vitest';
import {
  allocateLines,
  editsRecorded,
  linePaymentError,
  lineTotals,
  mainMethod,
  methodDeltas,
  methodTotals,
} from './addon-payments';

const G = 'gcash';
const C = 'cash';

describe('methodTotals / lineTotals', () => {
  it('sums per method and drops zeros', () => {
    expect(
      methodTotals([
        { modeId: G, amount: 500 },
        { modeId: C, amount: 250 },
        { modeId: G, amount: 300 },
        { modeId: C, amount: -250 },
      ]),
    ).toEqual([{ modeId: G, amount: 800 }]);
  });
  it('ignores unpaid lines', () => {
    expect(
      lineTotals([
        { modeId: G, paid: 800 },
        { modeId: null, paid: 0 },
      ]),
    ).toEqual([{ modeId: G, amount: 800 }]);
  });
});

describe('allocateLines', () => {
  it('keeps saved per-line values when they match the ledger', () => {
    const lines = [
      { total: 800, modeId: G, paid: 800 },
      { total: 250, modeId: C, paid: 250 },
    ];
    const ledger = [
      { modeId: G, amount: 800 },
      { modeId: C, amount: 250 },
    ];
    expect(allocateLines(lines, ledger).map(({ modeId, paid }) => ({ modeId, paid }))).toEqual([
      { modeId: G, paid: 800 },
      { modeId: C, paid: 250 },
    ]);
  });

  it('places an older split whole on the lines it fits (₱550 GCash + ₱250 Cash)', () => {
    const lines = [
      { total: 800, modeId: null, paid: null },
      { total: 250, modeId: null, paid: null },
    ];
    const ledger = [
      { modeId: G, amount: 550 },
      { modeId: C, amount: 250 },
    ];
    expect(allocateLines(lines, ledger)).toEqual([
      { modeId: G, paid: 550, parts: [{ modeId: G, amount: 550 }] },
      { modeId: C, paid: 250, parts: [{ modeId: C, amount: 250 }] },
    ]);
  });

  it('spreads older payments over lines in order', () => {
    const lines = [
      { total: 800, modeId: null, paid: null },
      { total: 250, modeId: null, paid: null },
    ];
    expect(allocateLines(lines, [{ modeId: G, amount: 800 }])).toEqual([
      { modeId: G, paid: 800, parts: [{ modeId: G, amount: 800 }] },
      { modeId: null, paid: 0, parts: [] },
    ]);
  });

  it('lists every method on a line paid by several', () => {
    const lines = [{ total: 1050, modeId: null, paid: null }];
    const ledger = [
      { modeId: G, amount: 550 },
      { modeId: C, amount: 250 },
    ];
    expect(allocateLines(lines, ledger)).toEqual([
      {
        modeId: G,
        paid: 800,
        parts: [
          { modeId: G, amount: 550 },
          { modeId: C, amount: 250 },
        ],
      },
    ]);
  });

  it('spreads a method that fits on no single line', () => {
    const lines = [
      { total: 200, modeId: null, paid: null },
      { total: 200, modeId: null, paid: null },
    ];
    const out = allocateLines(lines, [{ modeId: C, amount: 300 }]);
    expect(out.map((l) => l.paid)).toEqual([200, 100]);
  });

  it('re-spreads when the ledger changed elsewhere', () => {
    const lines = [{ total: 200, modeId: C, paid: 200 }];
    expect(allocateLines(lines, [{ modeId: G, amount: 200 }])[0]).toMatchObject({
      modeId: G,
      paid: 200,
    });
  });
});

describe('methodDeltas / editsRecorded', () => {
  it('new money only', () => {
    const d = methodDeltas(
      [{ modeId: G, amount: 800 }],
      [
        { modeId: G, amount: 800 },
        { modeId: C, amount: 250 },
      ],
    );
    expect(d).toEqual([{ modeId: C, amount: 250 }]);
    expect(editsRecorded(d)).toBe(false);
  });
  it('moving money between methods is an edit', () => {
    const d = methodDeltas([{ modeId: C, amount: 250 }], [{ modeId: G, amount: 250 }]);
    expect(d).toEqual([
      { modeId: C, amount: -250 },
      { modeId: G, amount: 250 },
    ]);
    expect(editsRecorded(d)).toBe(true);
  });
});

describe('mainMethod', () => {
  it('picks the largest, null when nothing paid', () => {
    expect(
      mainMethod([
        { modeId: C, amount: 250 },
        { modeId: G, amount: 800 },
      ]),
    ).toBe(G);
    expect(mainMethod([])).toBeNull();
  });
});

describe('linePaymentError', () => {
  const base = { name: 'Extra Pax', total: 800, modeId: G, paid: 800 };
  it('accepts a valid line and an unpaid one', () => {
    expect(linePaymentError(base)).toBeNull();
    expect(linePaymentError({ ...base, modeId: null, paid: 0 })).toBeNull();
  });
  it('needs a method when paid', () => {
    expect(linePaymentError({ ...base, modeId: null })).toMatch(/choose how/);
  });
  it('refuses paying more than the line', () => {
    expect(linePaymentError({ ...base, paid: 900 })).toMatch(/more than its total/);
  });
});
