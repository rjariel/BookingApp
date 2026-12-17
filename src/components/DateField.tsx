'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import MonthCalendar from '@/components/MonthCalendar';
import { phDateStr } from '@/lib/timezone';

// A date input that opens the app's month calendar (the booking form's
// picker) in a popup, in place of the browser's own date picker. Dates are
// "YYYY-MM-DD" strings. With `name` it posts like a native input, so it
// works in plain forms, server-action forms and GET filter forms, and it
// follows form.reset().

type Props = {
  /** Form field name; the value is posted as "YYYY-MM-DD" ('' when empty). */
  name?: string;
  /** Controlled value. Leave out and use `defaultValue` for an uncontrolled field. */
  value?: string;
  defaultValue?: string;
  /** Called with the picked date, or '' when cleared. */
  onChange?: (date: string) => void;
  min?: string;
  max?: string;
  required?: boolean;
  disabled?: boolean;
  id?: string;
  'aria-label'?: string;
  /** Classes for the field itself (match the form's other inputs). */
  className?: string;
  placeholder?: string;
};

const fmtShort = new Intl.DateTimeFormat('en-PH', {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
});

const label = (iso: string) => fmtShort.format(new Date(`${iso}T00:00:00Z`));

/** Popup width (px); the calendar's day buttons need about this much. */
const PANEL_WIDTH = 300;

export default function DateField({
  name,
  value: controlled,
  defaultValue = '',
  onChange,
  min,
  max,
  required,
  disabled,
  id,
  'aria-label': ariaLabel,
  className = '',
  placeholder = 'Pick a date',
}: Props) {
  const [inner, setInner] = useState(defaultValue);
  const value = controlled ?? inner;
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const hiddenRef = useRef<HTMLInputElement>(null);
  const panelId = useId();

  const set = (next: string) => {
    if (controlled === undefined) setInner(next);
    onChange?.(next);
  };

  // Uncontrolled: follow a new defaultValue, and form.reset().
  useEffect(() => {
    if (controlled === undefined) setInner(defaultValue);
  }, [defaultValue, controlled]);
  useEffect(() => {
    const form = hiddenRef.current?.form;
    if (!form || controlled !== undefined) return;
    const onReset = () => setInner(defaultValue);
    form.addEventListener('reset', onReset);
    return () => form.removeEventListener('reset', onReset);
  }, [defaultValue, controlled]);

  // Place the popup under the field (above it when there's no room below),
  // fixed to the viewport so dialogs and scroll boxes don't clip it.
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const r = triggerRef.current?.getBoundingClientRect();
      if (!r) return;
      const h = panelRef.current?.offsetHeight ?? 360;
      const below = r.bottom + 4;
      const top = below + h > window.innerHeight && r.top - h - 4 > 0 ? r.top - h - 4 : below;
      const left = Math.max(8, Math.min(r.left, window.innerWidth - PANEL_WIDTH - 8));
      setPos({ top, left });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open]);

  // Close on outside click or Escape; Escape returns focus to the field.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!panelRef.current?.contains(t) && !triggerRef.current?.contains(t)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Close the calendar only: preventDefault keeps a surrounding <dialog> open.
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  // Fill the row like a full-width input; otherwise size to the date, like
  // the compact native inputs in filter bars.
  const full = /(^|\s)w-full(\s|$)/.test(className);

  return (
    <span className={`relative ${full ? 'block w-full' : 'inline-block'}`}>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel ? `${ariaLabel}: ${value ? label(value) : 'none'}` : undefined}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen((o) => !o)}
        className={`flex items-center justify-between gap-2 whitespace-nowrap text-left disabled:opacity-50 ${className}`}
      >
        <span className={value ? '' : 'text-zinc-400'}>{value ? label(value) : placeholder}</span>
        <CalendarIcon />
      </button>

      {/* Carries the value in the form; `required` is checked on it, so the
          browser's "fill out this field" message still appears. */}
      <input
        ref={hiddenRef}
        name={name}
        value={value}
        required={required}
        onChange={() => {}}
        onFocus={() => triggerRef.current?.focus()}
        tabIndex={-1}
        aria-hidden="true"
        className="pointer-events-none absolute bottom-0 left-1/2 h-px w-px opacity-0"
      />

      {open && (
        <div
          ref={panelRef}
          id={panelId}
          role="dialog"
          aria-label={ariaLabel ?? 'Choose a date'}
          style={{
            position: 'fixed',
            top: pos?.top ?? -9999,
            left: pos?.left ?? -9999,
            width: PANEL_WIDTH,
          }}
          className="z-[100] rounded-xl bg-white shadow-lg dark:bg-zinc-950"
        >
          <MonthCalendar
            value={value}
            min={min}
            max={max}
            today={phDateStr()}
            label={ariaLabel ?? 'Choose a date'}
            onChange={(d) => {
              set(d);
              setOpen(false);
              triggerRef.current?.focus();
            }}
          />
          {!required && value && (
            <div className="flex justify-end px-3 pb-2">
              <button
                type="button"
                onClick={() => {
                  set('');
                  setOpen(false);
                  triggerRef.current?.focus();
                }}
                className="text-xs text-zinc-500 underline"
              >
                Clear
              </button>
            </div>
          )}
        </div>
      )}
    </span>
  );
}

function CalendarIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" className="size-4 shrink-0 opacity-60" aria-hidden="true">
      <rect x="2" y="3" width="12" height="11" rx="2" stroke="currentColor" strokeWidth="1.4" />
      <path d="M2 6.5h12M5.5 1.75v2.5M10.5 1.75v2.5" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  );
}
