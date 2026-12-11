import { describe, expect, it } from 'vitest';
import { bookableStartTimes, computeFreeSlots, startTimeOptions } from './availability';

const date = new Date(2025, 0, 15); // Jan 15 2025 (local)
const h = (hour: number, min = 0) => new Date(2025, 0, 15, hour, min, 0, 0);

describe('computeFreeSlots', () => {
  it('returns full window when no bookings', () => {
    const slots = computeFreeSlots(date, []);
    expect(slots).toHaveLength(1);
    // biome-ignore lint/style/noNonNullAssertion: test assertions
    expect(slots[0]!.start).toEqual(h(9));
    // biome-ignore lint/style/noNonNullAssertion: test assertions
    expect(slots[0]!.end).toEqual(h(18));
  });

  it('returns nothing when fully booked', () => {
    const slots = computeFreeSlots(date, [{ startsAt: h(9), endsAt: h(18) }]);
    expect(slots).toHaveLength(0);
  });

  it('ignores zero-length (no studio time) bookings', () => {
    const slots = computeFreeSlots(date, [{ startsAt: h(12), endsAt: h(12) }]);
    expect(slots).toEqual([{ start: h(9), end: h(18) }]);
  });

  it('splits window around a mid-day booking', () => {
    const slots = computeFreeSlots(date, [{ startsAt: h(11), endsAt: h(13) }]);
    expect(slots).toHaveLength(2);
    // biome-ignore lint/style/noNonNullAssertion: test assertions
    expect(slots[0]!).toEqual({ start: h(9), end: h(11) });
    // biome-ignore lint/style/noNonNullAssertion: test assertions
    expect(slots[1]!).toEqual({ start: h(13), end: h(18) });
  });

  it('handles booking at start of window', () => {
    const slots = computeFreeSlots(date, [{ startsAt: h(9), endsAt: h(10) }]);
    expect(slots).toHaveLength(1);
    // biome-ignore lint/style/noNonNullAssertion: test assertions
    expect(slots[0]!).toEqual({ start: h(10), end: h(18) });
  });

  it('handles booking at end of window', () => {
    const slots = computeFreeSlots(date, [{ startsAt: h(17), endsAt: h(18) }]);
    expect(slots).toHaveLength(1);
    // biome-ignore lint/style/noNonNullAssertion: test assertions
    expect(slots[0]!).toEqual({ start: h(9), end: h(17) });
  });

  it('filters gaps smaller than 15 min', () => {
    // Two bookings leave a 10-min gap between 11:00 and 11:10
    const slots = computeFreeSlots(date, [
      { startsAt: h(9), endsAt: h(11) },
      { startsAt: h(11, 10), endsAt: h(18) },
    ]);
    expect(slots).toHaveLength(0);
  });

  it('keeps gaps exactly 15 min', () => {
    const slots = computeFreeSlots(date, [
      { startsAt: h(9), endsAt: h(11) },
      { startsAt: h(11, 15), endsAt: h(18) },
    ]);
    expect(slots).toHaveLength(1);
    // biome-ignore lint/style/noNonNullAssertion: test assertions
    expect(slots[0]!).toEqual({ start: h(11), end: h(11, 15) });
  });

  it('handles multiple bookings in order', () => {
    const slots = computeFreeSlots(date, [
      { startsAt: h(10), endsAt: h(11) },
      { startsAt: h(13), endsAt: h(14) },
      { startsAt: h(16), endsAt: h(17) },
    ]);
    expect(slots).toHaveLength(4);
    // biome-ignore lint/style/noNonNullAssertion: test assertions
    expect(slots[0]!).toEqual({ start: h(9), end: h(10) });
    // biome-ignore lint/style/noNonNullAssertion: test assertions
    expect(slots[1]!).toEqual({ start: h(11), end: h(13) });
    // biome-ignore lint/style/noNonNullAssertion: test assertions
    expect(slots[2]!).toEqual({ start: h(14), end: h(16) });
    // biome-ignore lint/style/noNonNullAssertion: test assertions
    expect(slots[3]!).toEqual({ start: h(17), end: h(18) });
  });

  it('handles unsorted bookings', () => {
    const slots = computeFreeSlots(date, [
      { startsAt: h(14), endsAt: h(15) },
      { startsAt: h(10), endsAt: h(11) },
    ]);
    expect(slots).toHaveLength(3);
    // biome-ignore lint/style/noNonNullAssertion: test assertions
    expect(slots[0]!.start).toEqual(h(9));
    // biome-ignore lint/style/noNonNullAssertion: test assertions
    expect(slots[1]!.start).toEqual(h(11));
    // biome-ignore lint/style/noNonNullAssertion: test assertions
    expect(slots[2]!.start).toEqual(h(15));
  });

  it('clips bookings that extend past window end', () => {
    const slots = computeFreeSlots(date, [{ startsAt: h(17), endsAt: h(19) }]);
    expect(slots).toHaveLength(1);
    // biome-ignore lint/style/noNonNullAssertion: test assertions
    expect(slots[0]!).toEqual({ start: h(9), end: h(17) });
  });
});

describe('bookableStartTimes', () => {
  // PH day 2026-12-10, open 09:00–12:00.
  const open = new Date('2026-12-10T09:00:00+08:00');
  const at = (hhmm: string) => new Date(`2026-12-10T${hhmm}:00+08:00`);
  const hhmm = (ds: Date[]) =>
    ds.map((d) => d.toLocaleTimeString('en-GB', { timeZone: 'Asia/Manila' }).slice(0, 5));

  it('offers every 30-minute start where the session fits', () => {
    const free = [{ start: at('09:00'), end: at('12:00') }];
    expect(hhmm(bookableStartTimes(free, 60, open))).toEqual([
      '09:00',
      '09:30',
      '10:00',
      '10:30',
      '11:00',
    ]);
  });

  it('skips starts that would run into the next booking', () => {
    // Booked 10:15–11:00 → free 09:00–10:15 and 11:00–12:00.
    const free = [
      { start: at('09:00'), end: at('10:15') },
      { start: at('11:00'), end: at('12:00') },
    ];
    expect(hhmm(bookableStartTimes(free, 45, open))).toEqual(['09:00', '09:30', '11:00']);
  });

  it('snaps a free range that starts off-grid to the next grid point', () => {
    const free = [{ start: at('09:20'), end: at('11:00') }];
    expect(hhmm(bookableStartTimes(free, 30, open))).toEqual(['09:30', '10:00', '10:30']);
  });

  it('respects the earliest allowed start (lead time)', () => {
    const free = [{ start: at('09:00'), end: at('12:00') }];
    expect(hhmm(bookableStartTimes(free, 60, open, 30, at('10:05')))).toEqual(['10:30', '11:00']);
  });

  it('returns nothing for a zero-length package or no room', () => {
    expect(bookableStartTimes([{ start: at('09:00'), end: at('12:00') }], 0, open)).toEqual([]);
    expect(bookableStartTimes([{ start: at('09:00'), end: at('09:45') }], 60, open)).toEqual([]);
  });
});

describe('startTimeOptions', () => {
  // PH day 2026-12-09, open 10:00–19:00, booked 12:00–12:30 and 14:00–14:30.
  const at = (hhmm: string) => new Date(`2026-12-09T${hhmm}:00+08:00`);
  const open = at('10:00');
  const close = at('19:00');
  const bookings = [
    { startsAt: at('12:00'), endsAt: at('12:30') },
    { startsAt: at('14:00'), endsAt: at('14:30') },
  ];
  const free = computeFreeSlots(new Date('2026-12-09T00:00:00+08:00'), bookings, {
    openHour: 10,
    closeHour: 19,
  });
  const fmt = (os: ReturnType<typeof startTimeOptions>) =>
    os.map(
      (o) =>
        `${o.startsAt.toLocaleTimeString('en-GB', { timeZone: 'Asia/Manila' }).slice(0, 5)} ${o.status}`,
    );

  it('marks booked starts and starts that would run into a booking', () => {
    const got = fmt(startTimeOptions(free, bookings, 60, open, close));
    expect(got.slice(0, 10)).toEqual([
      '10:00 open',
      '10:30 open',
      '11:00 open',
      '11:30 unavailable',
      '12:00 booked',
      '12:30 open',
      '13:00 open',
      '13:30 unavailable',
      '14:00 booked',
      '14:30 open',
    ]);
    // Last start that still ends by closing.
    expect(got.at(-1)).toBe('18:00 open');
  });

  it('agrees with bookableStartTimes on which starts are open', () => {
    const openStarts = startTimeOptions(free, bookings, 30, open, close)
      .filter((o) => o.status === 'open')
      .map((o) => o.startsAt);
    expect(openStarts).toEqual(bookableStartTimes(free, 30, open));
  });

  it('leaves out starts before the lead time', () => {
    const got = fmt(startTimeOptions(free, bookings, 60, open, close, 30, at('11:50')));
    expect(got.slice(0, 2)).toEqual(['12:00 booked', '12:30 open']);
  });
});
