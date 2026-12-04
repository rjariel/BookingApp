import { describe, expect, it } from 'vitest';
import { defaultPaidOn, resolvePaidAt } from './booking-timing';

// 2026-12-04 11:10 PH
const NOW = new Date('2026-12-04T11:10:00+08:00');
const SESSION_DEC3 = new Date('2026-12-03T18:30:00+08:00');

describe('defaultPaidOn', () => {
  it('is today for a session today or later', () => {
    expect(defaultPaidOn('2026-12-04', '2026-12-04')).toBe('2026-12-04');
    expect(defaultPaidOn('2026-12-09', '2026-12-04')).toBe('2026-12-04');
  });

  it('is the session date when the session already passed', () => {
    expect(defaultPaidOn('2026-12-03', '2026-12-04')).toBe('2026-12-03');
  });
});

describe('resolvePaidAt', () => {
  it('is now for today or a blank date', () => {
    expect(resolvePaidAt('2026-12-04', SESSION_DEC3, NOW)).toEqual({ ok: true, paidAt: NOW });
    expect(resolvePaidAt(undefined, SESSION_DEC3, NOW)).toEqual({ ok: true, paidAt: NOW });
    expect(resolvePaidAt('', SESSION_DEC3, NOW)).toEqual({ ok: true, paidAt: NOW });
  });

  it('uses the session time when paid on the (past) session day', () => {
    // Dela Fuente: Dec 3 6:30 PM session entered on Dec 4.
    expect(resolvePaidAt('2026-12-03', SESSION_DEC3, NOW)).toEqual({
      ok: true,
      paidAt: SESSION_DEC3,
    });
  });

  it('uses noon PH for another past day (e.g. a deposit taken earlier)', () => {
    const r = resolvePaidAt('2026-11-27', SESSION_DEC3, NOW);
    expect(r).toEqual({ ok: true, paidAt: new Date('2026-11-27T12:00:00+08:00') });
  });

  it('rejects a future date and junk', () => {
    expect(resolvePaidAt('2026-12-05', SESSION_DEC3, NOW).ok).toBe(false);
    expect(resolvePaidAt('12/03/2026', SESSION_DEC3, NOW).ok).toBe(false);
  });
});
