import { describe, expect, it } from 'vitest';
import {
  checkReceiptDataUrl,
  isBookableDate,
  lastBookableDate,
  normalizePhMobile,
  onlineBookingNote,
  orderPaymentModes,
  paysAtStudio,
  RECEIPT_MAX_CHARS,
} from './online-booking';

describe('checkReceiptDataUrl', () => {
  it('accepts a JPEG data URL', () => {
    expect(checkReceiptDataUrl('data:image/jpeg;base64,/9j/4AAQSkZJRg==')).toEqual({ ok: true });
  });

  it('rejects empty, non-image and oversized values', () => {
    expect(checkReceiptDataUrl('').ok).toBe(false);
    expect(checkReceiptDataUrl('data:text/html;base64,PGgxPg==').ok).toBe(false);
    expect(checkReceiptDataUrl('data:image/svg+xml;base64,PHN2Zz4=').ok).toBe(false);
    expect(checkReceiptDataUrl('https://example.com/a.jpg').ok).toBe(false);
    expect(checkReceiptDataUrl(`data:image/jpeg;base64,${'A'.repeat(RECEIPT_MAX_CHARS)}`).ok).toBe(
      false,
    );
  });
});

describe('normalizePhMobile', () => {
  it('normalizes the common ways people type a PH mobile number', () => {
    expect(normalizePhMobile('0917 123 4567')).toBe('09171234567');
    expect(normalizePhMobile('+63 917-123-4567')).toBe('09171234567');
    expect(normalizePhMobile('639171234567')).toBe('09171234567');
    expect(normalizePhMobile('9171234567')).toBe('09171234567');
  });

  it('rejects anything else', () => {
    expect(normalizePhMobile('12345')).toBeNull();
    expect(normalizePhMobile('0817 123 4567')).toBeNull();
    expect(normalizePhMobile('(02) 8123 4567')).toBeNull();
  });
});

describe('booking window', () => {
  it('runs from today to 60 days ahead, across a year end', () => {
    expect(lastBookableDate('2026-12-08')).toBe('2027-02-06');
    expect(isBookableDate('2026-12-08', '2026-12-08')).toBe(true);
    expect(isBookableDate('2027-02-06', '2026-12-08')).toBe(true);
    expect(isBookableDate('2027-02-07', '2026-12-08')).toBe(false);
    expect(isBookableDate('2026-12-07', '2026-12-08')).toBe(false);
    expect(isBookableDate('2026-13-01', '2026-12-08')).toBe(false);
  });
});

describe('payment modes on /book', () => {
  it('treats only Cash as paid at the studio', () => {
    expect(paysAtStudio(' cash ')).toBe(true);
    expect(paysAtStudio('GCash')).toBe(false);
    expect(paysAtStudio('BDO')).toBe(false);
  });

  it('puts GCash first, then Cash, then the rest by name', () => {
    const names = ['UnionBank', 'Cash', 'BDO', 'GCash', 'BPI'].map((name) => ({ name }));
    expect(orderPaymentModes(names).map((m) => m.name)).toEqual([
      'GCash',
      'Cash',
      'BDO',
      'BPI',
      'UnionBank',
    ]);
  });

  it('writes a note staff can act on', () => {
    expect(onlineBookingNote('Cash')).toBe('Online booking: will pay Cash at the studio.');
    expect(onlineBookingNote('GCash')).toContain('GCash payment screenshot');
    expect(onlineBookingNote('GCash')).toContain('Facebook');
  });
});
