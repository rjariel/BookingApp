'use client';

import Image from 'next/image';
import { useEffect, useId, useRef, useState, useTransition } from 'react';
import MonthCalendar from '@/components/MonthCalendar';
import { paysAtStudio, STUDIO_FACEBOOK_URL } from '@/lib/online-booking';
import { detailLines, durationText, peso } from '@/lib/package-format';
import {
  getStartTimes,
  type StartTimeChoice,
  type SubmittedBooking,
  submitOnlineBooking,
} from '../actions';

type PackageOption = {
  id: string;
  name: string;
  price: string;
  durationMin: number;
  details: string | null;
  /** Sample photo (`/package-image/…`), or null when the package has none. */
  imageUrl: string | null;
};

type PaymentModeOption = { id: string; name: string };

type Props = {
  packages: PackageOption[];
  /** Active payment modes from Settings, GCash first. */
  paymentModes: PaymentModeOption[];
  minDate: string;
  maxDate: string;
};

const fmtTime = new Intl.DateTimeFormat('en-PH', {
  timeZone: 'Asia/Manila',
  hour: 'numeric',
  minute: '2-digit',
});

const inputCls =
  'w-full rounded-lg border border-zinc-300 bg-white px-3 py-2.5 text-base text-zinc-900 shadow-sm focus:border-zinc-500 focus:outline-none focus:ring-2 focus:ring-zinc-500/30 sm:text-sm dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100';
const labelCls = 'mb-1.5 block text-sm font-medium text-zinc-800 dark:text-zinc-200';
const legendCls = 'mb-3 flex items-center gap-2 text-base font-semibold';

/** House rule shown at the top of the form. Display only: nothing is checked. */
function ChildrenRule() {
  return (
    <div
      role="note"
      className="flex gap-3 rounded-xl border-2 border-yellow-300 bg-yellow-50 px-4 py-3 text-zinc-900 dark:border-yellow-300/70 dark:bg-yellow-300/10 dark:text-zinc-100"
    >
      <span
        aria-hidden="true"
        className="flex size-6 shrink-0 items-center justify-center rounded-full bg-black text-sm font-bold text-yellow-300 dark:bg-yellow-300 dark:text-black"
      >
        !
      </span>
      <p className="text-sm">
        <span className="font-semibold">Booking with kids?</span> Children 12 years old and below
        must be accompanied by a paying adult and must book at least the{' '}
        <span className="font-semibold">Duo</span> package.
      </p>
    </div>
  );
}

/** Receipt upload is off for now: clients send the payment screenshot on Facebook. */
function FacebookReceiptNote({ modeName }: { modeName: string }) {
  return (
    <div
      role="note"
      className="flex gap-3 rounded-xl border-2 border-yellow-300 bg-yellow-50 px-4 py-3 text-zinc-900 dark:border-yellow-300/70 dark:bg-yellow-300/10 dark:text-zinc-100"
    >
      <span
        aria-hidden="true"
        className="flex size-6 shrink-0 items-center justify-center rounded-full bg-black text-sm font-bold text-yellow-300 dark:bg-yellow-300 dark:text-black"
      >
        !
      </span>
      <div className="flex flex-col items-start gap-2.5 text-sm">
        <p>
          <span className="font-semibold">Send your payment screenshot.</span> After paying by{' '}
          {modeName}, message a screenshot of the payment to our Facebook page so we can confirm
          your booking.
        </p>
        <a
          href={STUDIO_FACEBOOK_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 rounded-lg bg-black px-3.5 py-2 text-sm font-semibold text-white transition-colors hover:bg-zinc-800 dark:bg-yellow-300 dark:text-black dark:hover:bg-yellow-200"
        >
          Open our Facebook page
          <span aria-hidden="true">↗</span>
          <span className="sr-only">(opens in a new tab)</span>
        </a>
      </div>
    </div>
  );
}

/** Shown when the client will pay cash: nothing to send before the session. */
function PayAtStudioNote() {
  return (
    <div
      role="note"
      className="flex gap-3 rounded-xl border-2 border-yellow-300 bg-yellow-50 px-4 py-3 text-zinc-900 dark:border-yellow-300/70 dark:bg-yellow-300/10 dark:text-zinc-100"
    >
      <span
        aria-hidden="true"
        className="flex size-6 shrink-0 items-center justify-center rounded-full bg-black text-sm font-bold text-yellow-300 dark:bg-yellow-300 dark:text-black"
      >
        !
      </span>
      <p className="text-sm">
        <span className="font-semibold">Pay at the studio.</span> Bring cash on your session day.
        We’ll message you to confirm your booking.
      </p>
    </div>
  );
}

function PaymentNote({ modeName }: { modeName: string }) {
  return paysAtStudio(modeName) ? <PayAtStudioNote /> : <FacebookReceiptNote modeName={modeName} />;
}

/** Explains greyed "Unavailable" times above the time grid, in English and Tagalog. */
function UnavailableNote({ duration }: { duration: string }) {
  return (
    <div
      role="note"
      className="mb-3 flex gap-3 rounded-xl border-2 border-yellow-300 bg-yellow-50 px-4 py-3 text-zinc-900 dark:border-yellow-300/70 dark:bg-yellow-300/10 dark:text-zinc-100"
    >
      <span
        aria-hidden="true"
        className="flex size-6 shrink-0 items-center justify-center rounded-full bg-black text-sm font-bold text-yellow-300 dark:bg-yellow-300 dark:text-black"
      >
        !
      </span>
      <div className="flex flex-col gap-1.5 text-sm">
        <p>
          <span className="font-semibold">“Unavailable”</span> times are free, but a {duration}{' '}
          session would run into another booking.
        </p>
        <p lang="tl">
          Bakante ang mga oras na <span className="font-semibold">“Unavailable”</span>, pero kung
          doon magsisimula ang {duration} na session, aabot ito sa susunod na booking.
        </p>
      </div>
    </div>
  );
}

const fmtShortDateIntl = new Intl.DateTimeFormat('en-PH', {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
});
/** "Fri, Dec 11" for a "YYYY-MM-DD" date. */
function fmtShortDate(date: string): string {
  return fmtShortDateIntl.format(new Date(`${date}T00:00:00Z`));
}

/** "YYYY-MM-DD" plus one day (UTC math, so the device's zone can't shift it). */
function nextDay(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/**
 * After a tap, bring the next step into view if it's still below the fold,
 * so phone users don't have to hunt for it. Pointer only (not keyboard), and
 * no animation for people who prefer reduced motion.
 */
function revealIfBelow(el: HTMLElement | null) {
  if (!el) return;
  if (el.getBoundingClientRect().top < window.innerHeight * 0.6) return;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  // Let the selection paint first.
  requestAnimationFrame(() =>
    el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' }),
  );
}

function ClockIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" className="size-3.5 shrink-0" aria-hidden="true">
      <circle cx="8" cy="8" r="6.25" stroke="currentColor" strokeWidth="1.5" />
      <path
        d="M8 4.75V8l2.25 1.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function StepNumber({ n }: { n: number }) {
  return (
    <span
      aria-hidden="true"
      className="flex size-6 items-center justify-center rounded-full bg-black text-xs font-semibold text-yellow-300 dark:bg-yellow-300 dark:text-black"
    >
      {n}
    </span>
  );
}

export default function BookingRequestForm({ packages, paymentModes, minDate, maxDate }: Props) {
  const ids = useId();
  const [packageId, setPackageId] = useState(packages.length === 1 ? (packages[0]?.id ?? '') : '');
  // Start on today so times show as soon as a package is picked (one tap less).
  const [date, setDate] = useState(minDate);
  // Until the client picks a day themselves, skip ahead past days with no open times.
  const dateTouched = useRef(false);
  const step1Ref = useRef<HTMLFieldSetElement>(null);
  const step2Ref = useRef<HTMLFieldSetElement>(null);
  const step3Ref = useRef<HTMLFieldSetElement>(null);
  const [times, setTimes] = useState<StartTimeChoice[] | null>(null);
  const [timesVersion, setTimesVersion] = useState(0); // bump to reload times
  const [timesError, setTimesError] = useState<string | null>(null);
  const [loadingTimes, setLoadingTimes] = useState(false);
  const [startsAt, setStartsAt] = useState('');
  const [paymentModeId, setPaymentModeId] = useState('');
  const [paymentMissing, setPaymentMissing] = useState(false);
  const step4Ref = useRef<HTMLFieldSetElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<SubmittedBooking | null>(null);
  const [submitting, startSubmit] = useTransition();
  const errorRef = useRef<HTMLParagraphElement>(null);

  const selected = packages.find((p) => p.id === packageId) ?? null;
  const paymentMode = paymentModes.find((m) => m.id === paymentModeId) ?? null;

  // Reload start times whenever the package or date changes, or after a slot was taken.
  // biome-ignore lint/correctness/useExhaustiveDependencies: timesVersion is a reload trigger
  useEffect(() => {
    setStartsAt('');
    setTimes(null);
    setTimesError(null);
    if (!packageId || !date) return;
    let cancelled = false;
    setLoadingTimes(true);
    getStartTimes(date, packageId)
      .then((res) => {
        if (cancelled) return;
        if (!res.ok) return setTimesError(res.error);
        const anyOpen = res.data.some((t) => t.status === 'open');
        if (!anyOpen && !dateTouched.current && date < maxDate) {
          setDate(nextDay(date)); // e.g. it's late in the day: try tomorrow
          return;
        }
        setTimes(res.data);
      })
      .catch(() => {
        if (!cancelled) setTimesError('Couldn’t load times. Check your connection and try again.');
      })
      .finally(() => {
        if (!cancelled) setLoadingTimes(false);
      });
    return () => {
      cancelled = true;
    };
  }, [packageId, date, timesVersion, maxDate]);

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const form = e.currentTarget;
    const showError = (msg: string) => {
      setError(msg);
      requestAnimationFrame(() => errorRef.current?.focus());
    };
    if (!packageId) return showError('Pick a package.');
    if (!startsAt) return showError('Pick a date and time.');
    if (!paymentModeId) {
      // Show the message at step 4 itself, not only beside the button.
      setPaymentMissing(true);
      step4Ref.current?.scrollIntoView({ block: 'center' });
      step4Ref.current?.querySelector<HTMLInputElement>('input[type="radio"]')?.focus();
      return;
    }

    const fd = new FormData(form);
    fd.set('packageId', packageId);
    fd.set('date', date);
    fd.set('startsAt', startsAt);
    fd.set('paymentModeId', paymentModeId);

    startSubmit(async () => {
      try {
        const res = await submitOnlineBooking(fd);
        if (res.ok) {
          setDone(res.data);
          window.scrollTo({ top: 0 });
        } else {
          showError(res.error);
          // The slot may be gone: refresh the times.
          if (res.error.includes('just taken')) setTimesVersion((v) => v + 1);
        }
      } catch {
        showError('We couldn’t send your booking. Check your connection and try again.');
      }
    });
  }

  if (done) {
    return (
      <div
        role="status"
        className="rounded-xl border border-emerald-200 bg-emerald-50 p-5 dark:border-emerald-900/60 dark:bg-emerald-950/30"
      >
        <h2 className="text-lg font-semibold text-emerald-900 dark:text-emerald-200">
          Booking request sent
        </h2>
        <p className="mt-1 text-sm text-emerald-900/80 dark:text-emerald-200/80">
          We’ve received your request. Your slot is held while we check it, and we’ll contact you to
          confirm.
        </p>
        <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
          <dt className="text-emerald-900/70 dark:text-emerald-200/70">Package</dt>
          <dd className="font-medium">{done.packageName}</dd>
          <dt className="text-emerald-900/70 dark:text-emerald-200/70">When</dt>
          <dd className="font-medium">
            {done.date}, {done.time}
          </dd>
          <dt className="text-emerald-900/70 dark:text-emerald-200/70">Payment</dt>
          <dd className="font-medium">{done.paymentModeName}</dd>
        </dl>
        <div className="mt-4">
          <PaymentNote modeName={done.paymentModeName} />
        </div>
      </div>
    );
  }

  return (
    // Bottom padding keeps the sticky summary bar from covering the Send button.
    <form
      onSubmit={onSubmit}
      className={`flex flex-col gap-6 ${selected ? 'pb-24' : ''}`}
      noValidate
    >
      <ChildrenRule />

      {/* 1. Package */}
      <fieldset ref={step1Ref} className="scroll-mt-4">
        <legend className={legendCls}>
          <StepNumber n={1} /> Choose a package
        </legend>
        <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
          {packages.map((p) => (
            // The whole card is the choice: the radio is visually hidden (still
            // there for keyboards and screen readers). The "Choose" pill is
            // just a visual cue and turns into "Selected" on the chosen card.
            <label
              key={p.id}
              onPointerUp={() => revealIfBelow(step2Ref.current)}
              className="group relative flex cursor-pointer flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white transition hover:border-zinc-400 active:scale-[0.99] has-checked:border-black has-checked:ring-4 has-checked:ring-yellow-300 has-focus-visible:ring-2 has-focus-visible:ring-zinc-500/50 motion-reduce:transition-none dark:border-zinc-800 dark:bg-zinc-950 dark:hover:border-zinc-600 dark:has-checked:border-yellow-300 dark:has-checked:ring-yellow-300/60"
            >
              <input
                type="radio"
                name="packageChoice"
                value={p.id}
                checked={packageId === p.id}
                onChange={() => setPackageId(p.id)}
                className="sr-only"
              />
              <span className="relative block">
                {p.imageUrl ? (
                  // Resized by Next's image optimizer to the card's width.
                  // Shown whole (contain) on black, so nothing is cropped.
                  <Image
                    src={p.imageUrl}
                    alt={`Sample of the ${p.name} package`}
                    width={800}
                    height={534}
                    sizes="(min-width: 640px) 336px, 50vw"
                    className="aspect-[3/2] w-full bg-black object-contain"
                  />
                ) : (
                  <span aria-hidden="true" className="block aspect-[3/2] w-full bg-black" />
                )}
                {/* Name and price over the photo, on an 80% black bar. */}
                <span className="absolute inset-x-0 bottom-0 flex items-baseline justify-between gap-2 bg-black/80 px-2.5 py-1.5 text-white sm:px-3.5 sm:py-2">
                  <span className="min-w-0 text-xs font-semibold uppercase leading-tight sm:text-base sm:tracking-wide">
                    {p.name}
                  </span>
                  <span className="shrink-0 whitespace-nowrap text-xs font-semibold sm:text-base">
                    {peso(parseFloat(p.price))}
                  </span>
                </span>
              </span>
              <span className="flex flex-1 flex-col gap-1 p-2.5 sm:p-3.5">
                <span className="flex items-start gap-1 text-xs text-zinc-600 sm:text-sm dark:text-zinc-400">
                  <span className="mt-px">
                    <ClockIcon />
                  </span>
                  <span className="line-clamp-2">
                    {[durationText(p.durationMin), ...detailLines(p.details)].join(' · ')}
                  </span>
                </span>
                <span aria-hidden="true" className="mt-auto pt-2">
                  <span className="flex items-center justify-center gap-1 rounded-lg border border-black bg-black py-1.5 text-sm font-semibold text-white transition-colors group-hover:bg-zinc-800 group-has-checked:bg-yellow-300 group-has-checked:text-black dark:border-white dark:bg-white dark:text-black dark:group-hover:bg-zinc-200 dark:group-has-checked:border-yellow-300 dark:group-has-checked:bg-yellow-300">
                    <span className="group-has-checked:hidden">Choose</span>
                    <span className="hidden items-center gap-1 group-has-checked:inline-flex">
                      <svg viewBox="0 0 16 16" fill="none" className="size-3.5" aria-hidden="true">
                        <path
                          d="M3.5 8.5l3 3 6-7"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                      Selected
                    </span>
                  </span>
                </span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      {/* 2. Date & time */}
      <fieldset ref={step2Ref} className="scroll-mt-4">
        <legend className={legendCls}>
          <StepNumber n={2} /> Pick a date and time
        </legend>
        <p className={labelCls}>Date</p>
        <MonthCalendar
          value={date}
          onChange={(d) => {
            dateTouched.current = true;
            setDate(d);
          }}
          min={minDate}
          max={maxDate}
          label="Date"
        />
        {!packageId && (
          <p className="mt-3 text-sm text-zinc-500">Choose a package above to see open times.</p>
        )}

        <div className="mt-4" aria-live="polite">
          {loadingTimes && <p className="text-sm text-zinc-500">Checking available times…</p>}
          {timesError && <p className="text-sm text-red-600 dark:text-red-400">{timesError}</p>}
          {times && !times.some((t) => t.status === 'open') && (
            <p className="mb-3 text-sm text-zinc-600 dark:text-zinc-400">
              No times left on this day for a {selected ? durationText(selected.durationMin) : ''}{' '}
              session. Please try another date.
            </p>
          )}
          {times && times.length > 0 && (
            <div role="radiogroup" aria-label="Start time">
              <p className={labelCls}>Start time</p>
              {selected && times.some((t) => t.status === 'unavailable') && (
                <UnavailableNote duration={durationText(selected.durationMin)} />
              )}
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                {times.map((t) => {
                  const open = t.status === 'open';
                  const time = fmtTime.format(new Date(t.startsAt));
                  return (
                    <label
                      onPointerUp={open ? () => revealIfBelow(step3Ref.current) : undefined}
                      key={t.startsAt}
                      className={
                        open
                          ? 'cursor-pointer rounded-lg border border-zinc-200 py-2 text-center text-sm font-medium transition-colors hover:border-zinc-400 has-checked:border-black has-checked:bg-yellow-300 has-checked:font-semibold has-checked:text-black has-focus-visible:ring-2 has-focus-visible:ring-zinc-500/40 dark:border-zinc-800 dark:has-checked:border-yellow-300'
                          : 'cursor-not-allowed rounded-lg border border-dashed border-zinc-200 bg-zinc-50 py-1 text-center text-sm text-zinc-400 dark:border-zinc-800 dark:bg-zinc-900/40 dark:text-zinc-600'
                      }
                    >
                      <input
                        type="radio"
                        name="timeChoice"
                        value={t.startsAt}
                        checked={startsAt === t.startsAt}
                        onChange={() => setStartsAt(t.startsAt)}
                        disabled={!open}
                        className="sr-only"
                      />
                      {open ? (
                        time
                      ) : (
                        <>
                          <span className="block line-through">{time}</span>
                          <span className="block text-[11px] leading-tight">
                            {t.status === 'booked' ? 'Booked' : 'Unavailable'}
                          </span>
                        </>
                      )}
                    </label>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </fieldset>

      {/* 3. Details */}
      <fieldset ref={step3Ref} className="flex scroll-mt-4 flex-col gap-4">
        <legend className={legendCls}>
          <StepNumber n={3} /> Your details
        </legend>
        <div>
          <label htmlFor={`${ids}-name`} className={labelCls}>
            Full name
          </label>
          <input
            id={`${ids}-name`}
            name="name"
            autoComplete="name"
            required
            maxLength={120}
            className={inputCls}
          />
        </div>
        <div>
          <label htmlFor={`${ids}-phone`} className={labelCls}>
            Mobile number
          </label>
          <input
            id={`${ids}-phone`}
            name="phone"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            placeholder="0917 123 4567"
            required
            className={inputCls}
          />
        </div>
        <div>
          <label htmlFor={`${ids}-email`} className={labelCls}>
            Email
          </label>
          <input
            id={`${ids}-email`}
            name="email"
            type="email"
            autoComplete="email"
            required
            className={inputCls}
          />
        </div>
        <div>
          <label htmlFor={`${ids}-notes`} className={labelCls}>
            Notes <span className="font-normal text-zinc-500">(optional)</span>
          </label>
          <textarea
            id={`${ids}-notes`}
            name="notes"
            rows={3}
            maxLength={1000}
            placeholder="Number of people, theme, anything we should know"
            className={inputCls}
          />
        </div>
        {/* Honeypot: hidden from people, filled by bots. */}
        <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
          <label>
            Website
            <input name="website" tabIndex={-1} autoComplete="off" />
          </label>
        </div>
      </fieldset>

      {/* 4. Mode of payment — receipt upload is off for now; screenshots go to Facebook. */}
      <fieldset
        ref={step4Ref}
        className="flex flex-col gap-4"
        aria-describedby={paymentMissing ? 'payment-mode-error' : undefined}
      >
        <legend className={legendCls}>
          <StepNumber n={4} /> How will you pay?{' '}
          <span className="text-sm font-normal text-zinc-500">(required)</span>
        </legend>
        <div className="flex flex-wrap gap-2">
          {paymentModes.map((m) => (
            <label
              key={m.id}
              className="cursor-pointer rounded-lg border border-zinc-300 bg-white px-4 py-2.5 text-sm font-semibold text-zinc-900 transition hover:border-zinc-500 has-checked:border-black has-checked:bg-yellow-300 has-checked:text-black has-focus-visible:ring-2 has-focus-visible:ring-zinc-500/50 motion-reduce:transition-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:has-checked:border-yellow-300 dark:has-checked:bg-yellow-300 dark:has-checked:text-black"
            >
              <input
                type="radio"
                name="paymentModeChoice"
                value={m.id}
                checked={paymentModeId === m.id}
                onChange={() => {
                  setPaymentModeId(m.id);
                  setPaymentMissing(false);
                }}
                required
                className="sr-only"
              />
              {m.name}
            </label>
          ))}
        </div>
        {paymentMissing && (
          <p
            id="payment-mode-error"
            role="alert"
            className="text-sm font-medium text-red-600 dark:text-red-400"
          >
            Choose how you’ll pay to send your booking.
          </p>
        )}
        {selected && (
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            {selected.name} is {peso(parseFloat(selected.price))}. Any balance is paid at the
            studio.
          </p>
        )}
        {paymentMode && <PaymentNote modeName={paymentMode.name} />}
      </fieldset>

      <div className="flex flex-col gap-3">
        {error && (
          <p
            ref={errorRef}
            tabIndex={-1}
            role="alert"
            className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 outline-none dark:bg-red-950/40 dark:text-red-300"
          >
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={submitting}
          className="rounded-lg bg-black px-4 py-3 text-base font-semibold text-white transition-colors hover:bg-zinc-800 disabled:opacity-50 dark:bg-yellow-300 dark:text-black dark:hover:bg-yellow-200"
        >
          {submitting ? 'Sending…' : 'Send booking request'}
        </button>
        <p className="text-center text-xs text-zinc-500">
          Your booking is confirmed once we’ve checked it.
        </p>
      </div>

      {/* Sticky summary: what they picked, always in view once a package is chosen. */}
      {selected && (
        <div className="fixed inset-x-0 bottom-0 z-20 border-t border-zinc-800 bg-black/95 text-white backdrop-blur pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3">
          <div className="mx-auto flex w-full max-w-2xl items-center gap-3 px-4">
            <div className="min-w-0 flex-1" aria-live="polite">
              <p className="flex items-baseline gap-2">
                <span className="truncate text-sm font-semibold uppercase tracking-wide">
                  {selected.name}
                </span>
                <span className="shrink-0 text-sm font-semibold text-yellow-300">
                  {peso(parseFloat(selected.price))}
                </span>
              </p>
              <p className="flex items-center gap-1 truncate text-xs text-zinc-300">
                <ClockIcon />
                <span className="truncate">
                  {durationText(selected.durationMin)}
                  {' · '}
                  {startsAt
                    ? `${fmtShortDate(date)}, ${fmtTime.format(new Date(startsAt))}`
                    : date
                      ? `${fmtShortDate(date)} · pick a time`
                      : 'pick a date and time'}
                </span>
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                step1Ref.current?.scrollIntoView({
                  behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches
                    ? 'auto'
                    : 'smooth',
                  block: 'start',
                })
              }
              className="shrink-0 rounded-lg border border-zinc-600 px-3 py-1.5 text-xs font-medium text-white hover:border-yellow-300 hover:text-yellow-300"
            >
              Change
            </button>
          </div>
        </div>
      )}
    </form>
  );
}
