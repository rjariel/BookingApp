import { describe, expect, it } from 'vitest';
import { summarizeModes } from './payment-mode-summary';

describe('summarizeModes', () => {
  it('adds each method across the month, largest first, with shares', () => {
    const s = summarizeModes([
      { modes: { Cash: { count: 2, amount: 300 }, GCash: { count: 1, amount: 500 } } },
      { modes: { GCash: { count: 2, amount: 700 }, BDO: { count: 1, amount: 500 } } },
    ]);
    expect(s.rows.map((r) => [r.mode, r.count, r.amount, r.share])).toEqual([
      ['GCash', 3, 1200, 60],
      ['BDO', 1, 500, 25],
      ['Cash', 2, 300, 15],
    ]);
    expect(s.total).toBe(2000);
    expect(s.count).toBe(6);
    expect(s.cash).toBe(300);
    expect(s.nonCash).toBe(1700);
  });

  it('nets corrections into their method and keeps centavos exact', () => {
    const s = summarizeModes([
      { modes: { GCash: { count: 1, amount: 100.1 } } },
      { modes: { GCash: { count: 0, amount: -0.2 }, Cash: { count: 1, amount: 0.3 } } },
    ]);
    expect(s.rows.find((r) => r.mode === 'GCash')?.amount).toBe(99.9);
    expect(s.total).toBe(100.2);
  });

  it('handles an empty month', () => {
    expect(summarizeModes([])).toEqual({ rows: [], cash: 0, nonCash: 0, total: 0, count: 0 });
  });

  it('treats "cash" in any case as cash', () => {
    expect(summarizeModes([{ modes: { cash: { count: 1, amount: 50 } } }]).cash).toBe(50);
  });
});
