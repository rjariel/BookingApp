import { describe, expect, it } from 'vitest';
import {
  allocateLines,
  editsRecorded,
  linePaymentError,
  lineTotals,
  mainMethod,
  methodDeltas,
  methodTotals,
  type ShownLine,
  shownTotals,
  submittedTotals,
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

describe('saving lines as shown (submittedTotals vs shownTotals)', () => {
  const shownFor = (
    lines: { addonId: string; total: number }[],
    ledger: { modeId: string | null; amount: number }[],
  ): ShownLine[] =>
    allocateLines(
      lines.map((l) => ({ total: l.total, modeId: null, paid: null })),
      ledger,
    ).map((a, i) => ({ ...a, addonId: lines[i]?.addonId ?? '' }));
  const asSubmitted = (shown: ShownLine[]) =>
    shown.map((s) => ({ addonId: s.addonId, modeId: s.paid > 0 ? s.modeId : null, paid: s.paid }));

  it('₱575 paid on a ₱574.50 line: unchanged save moves nothing, the ₱0.50 stays', () => {
    const shown = shownFor([{ addonId: 'a', total: 574.5 }], [{ modeId: C, amount: 575 }]);
    expect(shown[0]?.paid).toBe(574.5);
    const d = methodDeltas(shownTotals(shown), submittedTotals(asSubmitted(shown), shown));
    expect(d).toEqual([]);
    expect(editsRecorded(d)).toBe(false);
  });

  it('a removal recorded without a method (+₱100 Cash, −₱100 none): unchanged save moves nothing', () => {
    const shown = shownFor(
      [],
      [
        { modeId: C, amount: 100 },
        { modeId: null, amount: -100 },
      ],
    );
    expect(methodDeltas(shownTotals(shown), submittedTotals([], shown))).toEqual([]);
  });

  it('money recorded without a method stays on its line when saved unchanged', () => {
    const shown = shownFor([{ addonId: 'a', total: 250 }], [{ modeId: null, amount: 250 }]);
    const sub = asSubmitted(shown);
    expect(sub[0]).toEqual({ addonId: 'a', modeId: null, paid: 250 });
    expect(methodDeltas(shownTotals(shown), submittedTotals(sub, shown))).toEqual([]);
    expect(
      linePaymentError({ name: 'A', total: 250, modeId: null, paid: 250, unchanged: true }),
    ).toBeNull();
    expect(linePaymentError({ name: 'A', total: 250, modeId: null, paid: 250 })).toMatch(
      /choose how/,
    );
  });

  it('an older split line saved unchanged keeps both methods', () => {
    const shown = shownFor(
      [{ addonId: 'a', total: 350 }],
      [
        { modeId: G, amount: 175 },
        { modeId: C, amount: 175 },
      ],
    );
    expect(shown[0]?.parts).toHaveLength(2);
    expect(methodDeltas(shownTotals(shown), submittedTotals(asSubmitted(shown), shown))).toEqual(
      [],
    );
  });

  it('new money on another line is still recorded, and a real change is still a correction', () => {
    const shown = shownFor(
      [
        { addonId: 'a', total: 250 },
        { addonId: 'b', total: 200 },
      ],
      [{ modeId: C, amount: 250 }],
    );
    const sub = asSubmitted(shown).map((l) =>
      l.addonId === 'b' ? { ...l, modeId: G, paid: 200 } : l,
    );
    expect(methodDeltas(shownTotals(shown), submittedTotals(sub, shown))).toEqual([
      { modeId: G, amount: 200 },
    ]);
    const moved = asSubmitted(shown).map((l) => (l.addonId === 'a' ? { ...l, modeId: G } : l));
    const d = methodDeltas(shownTotals(shown), submittedTotals(moved, shown));
    expect(editsRecorded(d)).toBe(true);
  });
});
