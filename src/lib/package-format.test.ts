import { describe, expect, it } from 'vitest';
import { durationText, heroFromStats, peso } from './package-format';

describe('package formatters', () => {
  it('formats prices and durations like /book', () => {
    expect(peso(1149)).toBe('₱1,149');
    expect(durationText(30)).toBe('30 min');
    expect(durationText(60)).toBe('1 hr');
    expect(durationText(90)).toBe('1 hr 30 min');
  });

  it('hero "from" stats skip packages under 30 minutes', () => {
    expect(
      heroFromStats([
        { price: '149.00', durationMin: 10 },
        { price: '499.00', durationMin: 30 },
        { price: '899.00', durationMin: 60 },
      ]),
    ).toEqual({ fromPrice: '₱499', fromDuration: '30 min' });
    expect(heroFromStats([{ price: '149.00', durationMin: 10 }])).toBeNull();
  });
});
