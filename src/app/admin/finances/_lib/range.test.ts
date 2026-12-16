import { describe, expect, it } from 'vitest';
import { addDays, financeRange } from './range';

describe('addDays', () => {
  it('crosses month and year ends', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });
});

describe('financeRange', () => {
  it('keeps a valid range', () => {
    expect(financeRange({ from: '2026-12-01', to: '2026-12-15' })).toEqual({
      from: '2026-12-01',
      to: '2026-12-15',
    });
  });

  it('swaps a backwards range', () => {
    expect(financeRange({ from: '2026-12-15', to: '2026-12-01' })).toEqual({
      from: '2026-12-01',
      to: '2026-12-15',
    });
  });

  it('defaults to the start of this month through today', () => {
    const { from, to } = financeRange({ from: 'nope' });
    expect(from).toMatch(/^\d{4}-\d{2}-01$/);
    expect(to >= from).toBe(true);
  });
});
