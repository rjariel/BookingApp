import { describe, expect, it } from 'vitest';
import { bookCta, fmtHours, phYear } from './public-site';

describe('public site helpers', () => {
  it('formats store hours', () => {
    expect(fmtHours('10:00', '19:00')).toBe('10:00 AM – 7:00 PM');
    expect(fmtHours('09:30', '18:00', true)).toBe('9:30 AM–6 PM');
    expect(fmtHours('00:00', '12:00')).toBe('12:00 AM – 12:00 PM');
  });
  it('sends Book CTAs to Facebook while online booking is off', () => {
    expect(bookCta(true)).toEqual({ href: '/book', label: 'Book a Session', external: false });
    expect(bookCta(false).label).toBe('Message us to book');
    expect(bookCta(false).href).toMatch(/facebook\.com/);
  });
  it('uses the Philippine calendar year', () => {
    expect(phYear(new Date('2026-12-31T17:00:00Z'))).toBe('2027');
  });
});
