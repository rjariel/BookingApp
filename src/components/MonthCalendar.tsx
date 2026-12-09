'use client';

import { useEffect, useState } from 'react';

// A month grid for picking a day. Dates are "YYYY-MM-DD" strings and all the
// arithmetic is done in UTC, so the device's time zone never shifts a day.

type Props = {
  /** Selected date, or '' for none. */
  value: string;
  onChange: (date: string) => void;
  /** First and last selectable dates (inclusive). Omit for no limit (staff entering past sessions). */
  min?: string;
  max?: string;
  /** Today's date, marked with a dot. Defaults to `min`. */
  today?: string;
  disabled?: boolean;
  /** Labels the grid for screen readers. */
  label?: string;
};

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const fmtMonth = new Intl.DateTimeFormat('en-PH', {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});
const fmtLong = new Intl.DateTimeFormat('en-PH', {
  weekday: 'long',
  month: 'long',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
});

const pad = (n: number) => String(n).padStart(2, '0');
const utc = (ym: string, day = 1) => new Date(`${ym}-${pad(day)}T00:00:00Z`);

/** "YYYY-MM" shifted by `delta` months. */
function addMonths(ym: string, delta: number): string {
  const d = utc(ym);
  d.setUTCMonth(d.getUTCMonth() + delta);
  return d.toISOString().slice(0, 7);
}

export default function MonthCalendar({
  value,
  onChange,
  min,
  max,
  today = min,
  disabled,
  label,
}: Props) {
  const [month, setMonth] = useState((value || today || new Date().toISOString()).slice(0, 7));
  // Follow the selected date when it moves to another month from outside
  // (e.g. the form skipping ahead to the next day with open times).
  useEffect(() => {
    if (value) setMonth(value.slice(0, 7));
  }, [value]);

  const first = utc(month);
  const lead = first.getUTCDay(); // blanks before day 1 (weeks start on Sunday)
  const daysInMonth = new Date(
    Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0),
  ).getUTCDate();
  const canPrev = !min || month > min.slice(0, 7);
  const canNext = !max || month < max.slice(0, 7);

  const navCls =
    'flex size-9 items-center justify-center rounded-lg border border-zinc-200 text-zinc-800 transition-colors hover:border-zinc-400 disabled:invisible dark:border-zinc-800 dark:text-zinc-200';

  return (
    <div
      className={`rounded-xl border border-zinc-200 p-3 dark:border-zinc-800 ${disabled ? 'pointer-events-none opacity-50' : ''}`}
      aria-disabled={disabled || undefined}
    >
      <div className="mb-2 flex items-center justify-between">
        <button
          type="button"
          onClick={() => setMonth(addMonths(month, -1))}
          disabled={disabled || !canPrev}
          aria-label="Previous month"
          className={navCls}
        >
          <Chevron dir="left" />
        </button>
        <p className="text-sm font-semibold" aria-live="polite">
          {fmtMonth.format(first)}
        </p>
        <button
          type="button"
          onClick={() => setMonth(addMonths(month, 1))}
          disabled={disabled || !canNext}
          aria-label="Next month"
          className={navCls}
        >
          <Chevron dir="right" />
        </button>
      </div>

      <fieldset aria-label={label} className="grid grid-cols-7 gap-1 text-center">
        {WEEKDAYS.map((d) => (
          <span key={d} aria-hidden="true" className="py-1 text-xs font-medium text-zinc-500">
            {d}
          </span>
        ))}
        {Array.from({ length: lead }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed leading blanks
          <span key={`blank-${i}`} aria-hidden="true" />
        ))}
        {Array.from({ length: daysInMonth }, (_, i) => {
          const day = i + 1;
          const iso = `${month}-${pad(day)}`;
          const selectable = (!min || iso >= min) && (!max || iso <= max);
          const selected = iso === value;
          const isToday = iso === today;
          return (
            <button
              key={iso}
              type="button"
              disabled={disabled || !selectable}
              aria-pressed={selected}
              aria-label={`${fmtLong.format(utc(month, day))}${isToday ? ' (today)' : ''}`}
              onClick={() => onChange(iso)}
              className={`relative flex h-10 items-center justify-center rounded-lg text-sm transition-colors ${
                selected
                  ? 'border border-black bg-yellow-300 font-semibold text-black dark:border-yellow-300'
                  : selectable
                    ? 'font-medium text-zinc-900 hover:bg-zinc-100 dark:text-zinc-100 dark:hover:bg-zinc-800'
                    : 'cursor-not-allowed text-zinc-300 dark:text-zinc-700'
              }`}
            >
              {day}
              {isToday && !selected && (
                <span
                  aria-hidden="true"
                  className="absolute bottom-1 size-1 rounded-full bg-zinc-900 dark:bg-yellow-300"
                />
              )}
            </button>
          );
        })}
      </fieldset>
    </div>
  );
}

function Chevron({ dir }: { dir: 'left' | 'right' }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className="size-4" aria-hidden="true">
      <path
        d={dir === 'left' ? 'M10 3.5 5.5 8l4.5 4.5' : 'M6 3.5 10.5 8 6 12.5'}
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
