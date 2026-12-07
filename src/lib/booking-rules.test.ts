import { describe, expect, it } from 'vitest';
import {
  canEditBookingAddons,
  canEditBookingItems,
  durationLabel,
  usesStudioTime,
} from './booking-rules';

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

describe('canEditBookingAddons', () => {
  it('lets anyone edit add-ons on pending, confirmed and completed bookings', () => {
    for (const s of ['pending', 'confirmed', 'completed']) {
      expect(canEditBookingAddons(s)).toBe(true);
    }
  });

  it('keeps cancelled, no-show and rebooked bookings locked', () => {
    for (const s of ['cancelled', 'no_show', 'rebooked']) {
      expect(canEditBookingAddons(s)).toBe(false);
    }
  });
});

describe('usesStudioTime / durationLabel', () => {
  it('treats a 0-minute package as no studio time', () => {
    expect(usesStudioTime(0)).toBe(false);
    expect(durationLabel(0)).toBe('No studio time');
  });

  it('labels timed packages in minutes', () => {
    expect(usesStudioTime(45)).toBe(true);
    expect(durationLabel(45)).toBe('45 min');
  });
});
