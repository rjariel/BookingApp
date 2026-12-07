import { describe, expect, it } from 'vitest';
import { validDateParam, validMonthParam } from './timezone';

describe('validDateParam', () => {
  it('accepts real dates', () => {
    expect(validDateParam('2026-12-06')).toBe('2026-12-06');
    expect(validDateParam('2028-02-29')).toBe('2028-02-29');
  });

  it('rejects half-typed, impossible or malformed dates', () => {
    expect(validDateParam('0006-12-07')).toBeNull();
    expect(validDateParam('2026-02-30')).toBeNull();
    expect(validDateParam('2026-13-01')).toBeNull();
    expect(validDateParam('20261206')).toBeNull();
    expect(validDateParam(undefined)).toBeNull();
  });
});

describe('validMonthParam', () => {
  it('accepts real months and rejects the rest', () => {
    expect(validMonthParam('2026-12')).toBe('2026-12');
    expect(validMonthParam('0006-12')).toBeNull();
    expect(validMonthParam('2026-13')).toBeNull();
    expect(validMonthParam(undefined)).toBeNull();
  });
});
