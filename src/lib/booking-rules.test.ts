import { describe, expect, it } from 'vitest';
import { canEditBookingItems } from './booking-rules';

describe('canEditBookingItems', () => {
  it('lets anyone edit pending and confirmed bookings', () => {
    for (const s of ['pending', 'confirmed']) {
      expect(canEditBookingItems(s, 'staff')).toBe(true);
      expect(canEditBookingItems(s, 'admin')).toBe(true);
    }
  });

  it('lets only admins edit completed bookings', () => {
    expect(canEditBookingItems('completed', 'admin')).toBe(true);
    expect(canEditBookingItems('completed', 'staff')).toBe(false);
    expect(canEditBookingItems('completed', undefined)).toBe(false);
  });

  it('keeps cancelled, no-show and rebooked bookings locked', () => {
    for (const s of ['cancelled', 'no_show', 'rebooked']) {
      expect(canEditBookingItems(s, 'admin')).toBe(false);
    }
  });
});
