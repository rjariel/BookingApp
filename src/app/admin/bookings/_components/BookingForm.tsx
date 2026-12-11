'use client';

import Image from 'next/image';
import { startTransition, useActionState, useEffect, useRef, useState } from 'react';
import MonthCalendar from '@/components/MonthCalendar';
import { durationLabel, usesStudioTime } from '@/lib/booking-rules';
import { defaultPaidOn } from '@/lib/booking-timing';
import { phDateStr } from '@/lib/timezone';
import { type ActionResult, type DaySchedule, getDaySchedule } from '../actions';
import OverpaymentConfirm from './OverpaymentConfirm';

type Client = { id: string; name: string; phone: string | null; email: string | null };
type Package = {
  id: string;
  name: string;
  price: string;
  durationMin: number;
  details: string | null;
  /** Sample photo (`/package-image/…`), or null. */
  imageUrl: string | null;
};
type Addon = { id: string; name: string; price: string };
type PaymentMode = { id: string; name: string };

type Props = {
  clients: Client[];
  packages: Package[];
  addonsMap: Record<string, Addon[]>; // packageId -> addons[]
  paymentModes: PaymentMode[];
  /** Today in PH time ("YYYY-MM-DD"), from the server. */
  today: string;
  action: (formData: FormData) => Promise<ActionResult<{ id: string }>>;
};

const initialState: ActionResult<{ id: string }> | null = null;

// ── helpers ────────────────────────────────────────────────────────────

function peso(n: number) {
  return `₱${n.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

const fmtTime = new Intl.DateTimeFormat('en-PH', {
  timeZone: 'Asia/Manila',
  hour: 'numeric',
  minute: '2-digit',
});

const fmtDay = new Intl.DateTimeFormat('en-PH', {
  timeZone: 'Asia/Manila',
  weekday: 'short',
  month: 'short',
  day: 'numeric',
});

/** "HH:MM" (24h, PH time) for an instant — the value a time input takes. */
function phHHMM(d: Date): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Manila',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(d);
}

/** The instant for a PH date ("YYYY-MM-DD") and time ("HH:MM"). Studio time, whatever the device's zone. */
function phInstant(date: string, time: string): Date | null {
  if (!date || !time) return null;
  const d = new Date(`${date}T${time}:00+08:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Placeholder phone values some imported clients carry. */
function realPhone(phone: string | null): string | null {
  return phone && !/^n\/?a$/i.test(phone.trim()) ? phone : null;
}

// ── component ──────────────────────────────────────────────────────────

export default function BookingForm({
  clients,
  packages,
  addonsMap,
  paymentModes,
  today,
  action,
}: Props) {
  const dateRef = useRef<HTMLElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  // Client — nothing is picked until staff choose, so a booking can't land on the wrong person.
  const [createNewClient, setCreateNewClient] = useState(clients.length === 0);
  const [selectedClientId, setSelectedClientId] = useState('');
  const [newClientName, setNewClientName] = useState('');
  const selectedClient = clients.find((c) => c.id === selectedClientId) ?? null;

  // Package — chosen on purpose, not defaulted to the first one.
  const [selectedPkgId, setSelectedPkgId] = useState('');
  const selectedPkg = packages.find((p) => p.id === selectedPkgId);
  const availableAddons = addonsMap[selectedPkgId] ?? [];
  const blocksTime = selectedPkg ? usesStudioTime(selectedPkg.durationMin) : false;

  // Add-ons — { addonId: qty }
  const [selectedAddons, setSelectedAddons] = useState<Record<string, number>>({});
  // Add-ons are paid as one bucket, via a single method — separate from the deposit.
  const [addonsAmountPaid, setAddonsAmountPaid] = useState('');
  const [addonsPaymentModeId, setAddonsPaymentModeId] = useState('');

  const handlePackageChange = (newPkgId: string) => {
    setSelectedPkgId(newPkgId);
    // Add-ons are package-specific.
    setSelectedAddons({});
    setAddonsAmountPaid('');
    setAddonsPaymentModeId('');
  };

  // Date & time, in studio (PH) time.
  const todayPh = today || phDateStr();
  const [startDate, setStartDate] = useState(todayPh);
  const [startTime, setStartTime] = useState('');
  const startsAt = phInstant(startDate, startTime);
  const endsAt =
    startsAt && selectedPkg
      ? new Date(startsAt.getTime() + selectedPkg.durationMin * 60_000)
      : null;

  // The day's schedule for the chosen package: which grid times are free or booked.
  const [schedule, setSchedule] = useState<DaySchedule | null>(null);
  const [scheduleError, setScheduleError] = useState<string | null>(null);
  const durationMin = selectedPkg?.durationMin ?? 0;
  useEffect(() => {
    setSchedule(null);
    setScheduleError(null);
    if (!startDate || durationMin <= 0) return;
    let cancelled = false;
    getDaySchedule(startDate, durationMin)
      .then((res) => {
        if (cancelled) return;
        if (res.ok) setSchedule(res.data);
        else setScheduleError(res.error);
      })
      .catch(() => {
        if (!cancelled) setScheduleError('Couldn’t load the schedule for this day.');
      });
    return () => {
      cancelled = true;
    };
  }, [startDate, durationMin]);

  const overlaps =
    blocksTime && startsAt && endsAt && schedule
      ? schedule.busy.some((b) => startsAt < new Date(b.endsAt) && endsAt > new Date(b.startsAt))
      : false;

  // Payment
  const [amountPaid, setAmountPaid] = useState('');
  // When the money was collected. Follows the session date (today, or the
  // session day for a session that already passed) until staff change it.
  const [paidOnOverride, setPaidOnOverride] = useState<string | null>(null);
  const paidOn = paidOnOverride ?? defaultPaidOn(startDate, todayPh);

  // Totals
  const pkgPrice = selectedPkg ? parseFloat(selectedPkg.price) : 0;
  const addonsTotal = availableAddons.reduce((sum, a) => {
    const qty = selectedAddons[a.id] ?? 0;
    return qty > 0 ? sum + parseFloat(a.price) * qty : sum;
  }, 0);
  const grandTotal = pkgPrice + addonsTotal;
  const hasAddons = Object.values(selectedAddons).some((qty) => qty > 0);
  // Mirrors the server: add-ons payment is capped at the add-ons total.
  const totalPaid =
    (parseFloat(amountPaid) || 0) +
    (hasAddons ? Math.min(parseFloat(addonsAmountPaid) || 0, addonsTotal) : 0);
  const balance = Math.max(grandTotal - totalPaid, 0);

  const addonsJson = JSON.stringify(
    Object.entries(selectedAddons)
      .filter(([, qty]) => qty > 0)
      .map(([addonId, qty]) => ({ addonId, qty })),
  );

  const [state, formAction, pending] = useActionState(
    async (_prev: typeof initialState, formData: FormData) => {
      if (!createNewClient && !selectedClientId) {
        return { ok: false as const, error: 'Choose a client, or create a new one.' };
      }
      if (!selectedPkgId) return { ok: false as const, error: 'Choose a package.' };
      if (!startsAt) return { ok: false as const, error: 'Pick a date and start time.' };
      if (!formData.get('paymentModeId')) {
        return { ok: false as const, error: 'Choose a payment method.' };
      }
      formData.set('startsAt', startsAt.toISOString());
      formData.set('addonsJson', addonsJson);
      formData.set('itemsJson', '[]'); // Auto-deducted from package
      if (hasAddons) {
        formData.set('addonsAmountPaid', addonsAmountPaid || '0');
        formData.set('addonsPaymentModeId', addonsPaymentModeId);
      }
      return action(formData);
    },
    initialState,
  );

  // Bring an error into view: on phones Create is in the bottom bar, far from the message.
  useEffect(() => {
    if (state && !state.ok) errorRef.current?.scrollIntoView({ block: 'center' });
  }, [state]);

  function toggleAddon(addonId: string, checked: boolean) {
    setSelectedAddons((prev) => {
      const next = { ...prev };
      if (checked) next[addonId] = 1;
      else delete next[addonId];
      return next;
    });
  }

  function setAddonQty(addonId: string, qty: number) {
    setSelectedAddons((prev) => ({ ...prev, [addonId]: Math.max(1, qty) }));
  }

  // ── Render ─────────────────────────────────────────────────────────

  return (
    <form
      // Submit through onSubmit, not `action`: a form action makes React clear
      // every field after each attempt, so one validation error would wipe the
      // chosen package, payment method and typed details.
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        startTransition(() => formAction(fd));
      }}
      className={`grid max-w-5xl items-start gap-8 lg:grid-cols-[minmax(0,1fr)_20rem] ${selectedPkg ? 'pb-24 lg:pb-0' : ''}`}
    >
      <div className="space-y-8">
        {/* ── Client ────────────────────────────────────────────────── */}
        <section className={sectionCls}>
          <h2 className={headingCls}>Client</h2>

          {!createNewClient ? (
            <div className="space-y-2">
              <input type="hidden" name="clientId" value={selectedClientId} />
              {selectedClient ? (
                <div className="flex items-center justify-between gap-3 rounded-md border border-zinc-300 px-3 py-2.5 dark:border-zinc-600">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-zinc-900 dark:text-zinc-100">
                      {selectedClient.name}
                    </p>
                    <p className="truncate text-xs text-zinc-500">
                      {[realPhone(selectedClient.phone), selectedClient.email]
                        .filter(Boolean)
                        .join(' · ') || 'No contact details'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedClientId('')}
                    className="shrink-0 text-sm text-zinc-600 underline-offset-2 hover:underline dark:text-zinc-400"
                  >
                    Change
                  </button>
                </div>
              ) : (
                <ClientSearch
                  clients={clients}
                  onPick={setSelectedClientId}
                  onCreate={(name) => {
                    setNewClientName(name);
                    setCreateNewClient(true);
                  }}
                />
              )}
              <button
                type="button"
                onClick={() => setCreateNewClient(true)}
                className="text-xs text-zinc-500 underline-offset-2 hover:underline dark:text-zinc-400"
              >
                + Create new client instead
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              <Field
                label="Name *"
                name="clientName"
                required
                placeholder="Full name"
                defaultValue={newClientName}
              />
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Phone" name="clientPhone" placeholder="09XX XXX XXXX" />
                <Field
                  label="Email *"
                  name="clientEmail"
                  type="email"
                  required
                  placeholder="client@example.com"
                />
              </div>
              {clients.length > 0 && (
                <button
                  type="button"
                  onClick={() => setCreateNewClient(false)}
                  className="text-xs text-zinc-500 underline-offset-2 hover:underline dark:text-zinc-400"
                >
                  ← Pick existing client instead
                </button>
              )}
            </div>
          )}

          <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-md border border-zinc-200 px-3 py-2.5 has-[:checked]:border-yellow-300 has-[:checked]:bg-yellow-300/15 dark:border-zinc-700">
            <input
              type="checkbox"
              name="walkIn"
              className="mt-0.5 h-4 w-4 rounded border-zinc-300 text-zinc-900 dark:border-zinc-600"
            />
            <span>
              <span className="block text-sm font-medium text-zinc-900 dark:text-zinc-100">
                Walk-in
              </span>
              <span className="block text-xs text-zinc-500">
                Tick if the client came to the studio without booking ahead.
              </span>
            </span>
          </label>
        </section>

        {/* ── Package ───────────────────────────────────────────────── */}
        <section className={sectionCls}>
          <h2 className={headingCls}>Package *</h2>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            {packages.map((p) => (
              <label
                key={p.id}
                onPointerUp={() => revealIfBelow(dateRef.current)}
                className="group relative flex cursor-pointer flex-col overflow-hidden rounded-xl border border-zinc-200 bg-white transition hover:border-zinc-400 has-checked:border-black has-checked:ring-4 has-checked:ring-yellow-300 has-focus-visible:ring-2 has-focus-visible:ring-zinc-500/50 dark:border-zinc-800 dark:bg-zinc-950 dark:hover:border-zinc-600 dark:has-checked:border-yellow-300 dark:has-checked:ring-yellow-300/60"
              >
                <input
                  type="radio"
                  name="packageId"
                  value={p.id}
                  checked={selectedPkgId === p.id}
                  onChange={() => handlePackageChange(p.id)}
                  className="sr-only"
                />
                <span className="relative block">
                  {p.imageUrl ? (
                    <Image
                      src={p.imageUrl}
                      alt=""
                      width={600}
                      height={400}
                      sizes="(min-width: 640px) 220px, 50vw"
                      className="aspect-[3/2] w-full bg-black object-contain"
                    />
                  ) : (
                    <span aria-hidden="true" className="block aspect-[3/2] w-full bg-black" />
                  )}
                  <span className="absolute inset-x-0 bottom-0 flex items-baseline justify-between gap-2 bg-black/80 px-2.5 py-1.5 text-white">
                    <span className="min-w-0 text-xs font-semibold uppercase leading-tight tracking-wide">
                      {p.name}
                    </span>
                    <span className="shrink-0 whitespace-nowrap text-xs font-semibold">
                      {peso(parseFloat(p.price))}
                    </span>
                  </span>
                </span>
                <span className="flex flex-1 items-start justify-between gap-2 p-2">
                  <span className="flex min-w-0 items-start gap-1 text-xs text-zinc-600 dark:text-zinc-400">
                    <ClockIcon />
                    <span className="line-clamp-2">
                      {[durationLabel(p.durationMin), p.details?.split('\n')[0]?.trim()]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </span>
                  <span
                    aria-hidden="true"
                    className="hidden size-5 shrink-0 items-center justify-center rounded-full bg-yellow-300 text-black group-has-checked:flex"
                  >
                    <CheckIcon />
                  </span>
                </span>
              </label>
            ))}
          </div>

          {availableAddons.length > 0 && (
            <div>
              <p className={labelCls}>Add-ons</p>
              <div className="divide-y divide-zinc-100 rounded-md border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-700">
                {availableAddons.map((a) => {
                  const checked = Boolean(selectedAddons[a.id]);
                  const qty = selectedAddons[a.id] ?? 1;
                  return (
                    <div key={a.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                      <label className="flex min-w-0 cursor-pointer items-center gap-3">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => toggleAddon(a.id, e.target.checked)}
                          className="h-4 w-4 rounded border-zinc-300 text-zinc-900 dark:border-zinc-600"
                        />
                        <span className="text-sm text-zinc-800 dark:text-zinc-200">{a.name}</span>
                      </label>
                      <div className="flex shrink-0 items-center gap-3">
                        {checked && (
                          <input
                            type="number"
                            min={1}
                            value={qty}
                            aria-label={`${a.name} quantity`}
                            onChange={(e) => setAddonQty(a.id, parseInt(e.target.value, 10) || 1)}
                            className="w-14 rounded-md border border-zinc-200 px-2 py-1 text-center text-sm dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                          />
                        )}
                        <span
                          className={`w-20 text-right text-sm ${checked ? 'font-medium text-zinc-800 dark:text-zinc-200' : 'text-zinc-400'}`}
                        >
                          {peso(parseFloat(a.price) * (checked ? qty : 1))}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        {/* ── Date & Time ───────────────────────────────────────────── */}
        <section ref={dateRef} className={`${sectionCls} scroll-mt-4`}>
          <h2 className={headingCls}>Date &amp; time</h2>

          <div className="grid gap-4 sm:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
            <div>
              <p className={labelCls}>Date *</p>
              <MonthCalendar
                value={startDate}
                onChange={setStartDate}
                today={todayPh}
                label="Date"
              />
            </div>
            <div className="space-y-3">
              <label className="block">
                <span className={labelCls}>Time *</span>
                <input
                  type="time"
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                  className={inputCls}
                  required
                />
              </label>
              {selectedPkg && !blocksTime && (
                <p className="text-sm text-zinc-600 dark:text-zinc-400">
                  No studio time — this visit doesn&apos;t block the schedule.
                </p>
              )}

              {!selectedPkg && (
                <p className="text-sm text-zinc-500">Choose a package to see open times.</p>
              )}

              {blocksTime && scheduleError && (
                <p className="text-sm text-red-600 dark:text-red-400">{scheduleError}</p>
              )}

              {blocksTime && schedule && schedule.options.length > 0 && (
                <div>
                  <p className="mb-2 text-xs text-zinc-500">
                    Tap an open time, or type a free time above.
                  </p>
                  <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                    {schedule.options.map((o) => {
                      const value = phHHMM(new Date(o.startsAt));
                      const label = fmtTime.format(new Date(o.startsAt));
                      if (o.status !== 'open') {
                        return (
                          <div
                            key={o.startsAt}
                            className="rounded-md border border-dashed border-zinc-200 bg-zinc-50 py-1 text-center text-xs text-zinc-400 dark:border-zinc-800 dark:bg-zinc-900/40 dark:text-zinc-600"
                          >
                            <span className="block line-through">{label}</span>
                            <span className="block text-[10px]">
                              {o.status === 'booked' ? 'Booked' : 'Too short'}
                            </span>
                          </div>
                        );
                      }
                      const active = startTime === value;
                      return (
                        <button
                          key={o.startsAt}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setStartTime(value)}
                          className={`rounded-md border py-2 text-center text-sm font-medium transition-colors ${
                            active
                              ? 'border-black bg-yellow-300 font-semibold text-black dark:border-yellow-300'
                              : 'border-zinc-200 text-zinc-800 hover:border-zinc-400 dark:border-zinc-700 dark:text-zinc-200'
                          }`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {endsAt && selectedPkg && blocksTime && (
                <p className="text-sm text-zinc-600 dark:text-zinc-400">
                  Ends at{' '}
                  <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                    {fmtTime.format(endsAt)}
                  </span>{' '}
                  · {durationLabel(selectedPkg.durationMin)}
                </p>
              )}

              {overlaps && (
                <p
                  role="alert"
                  className="rounded-md border-2 border-yellow-300 bg-yellow-50 px-3 py-2 text-sm text-zinc-900 dark:border-yellow-300/70 dark:bg-yellow-300/10 dark:text-zinc-100"
                >
                  This time overlaps another booking that day (pending or confirmed). Choose a
                  different time.
                </p>
              )}
            </div>
          </div>
        </section>

        {/* ── Payment ───────────────────────────────────────────────── */}
        <section className={sectionCls}>
          <h2 className={headingCls}>Payment</h2>
          <fieldset>
            <legend className={labelCls}>Payment method *</legend>
            <div className="flex flex-wrap gap-2">
              {paymentModes.map((m) => (
                <label
                  key={m.id}
                  className="cursor-pointer rounded-lg border border-zinc-200 px-4 py-2 text-sm font-medium text-zinc-800 transition-colors hover:border-zinc-400 has-checked:border-black has-checked:bg-yellow-300 has-checked:text-black has-focus-visible:ring-2 has-focus-visible:ring-zinc-500/50 dark:border-zinc-700 dark:text-zinc-200 dark:has-checked:border-yellow-300"
                >
                  <input type="radio" name="paymentModeId" value={m.id} className="sr-only" />
                  {m.name}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block">
              <span className={labelCls}>Amount paid *</span>
              <input
                type="number"
                name="amountPaid"
                min={0}
                step="0.01"
                inputMode="decimal"
                placeholder="0.00"
                value={amountPaid}
                onChange={(e) => setAmountPaid(e.target.value)}
                className={inputCls}
                required
              />
              {selectedPkg && pkgPrice > 0 && (
                <span className="mt-1.5 flex gap-2">
                  <button
                    type="button"
                    onClick={() => setAmountPaid(String(pkgPrice))}
                    className={chipCls}
                  >
                    Paid in full · {peso(pkgPrice)}
                  </button>
                  <button type="button" onClick={() => setAmountPaid('0')} className={chipCls}>
                    Not paid yet
                  </button>
                </span>
              )}
            </label>
            <label className="block">
              <span className={labelCls}>Date paid *</span>
              <input
                type="date"
                name="paidOn"
                max={todayPh}
                value={paidOn}
                onChange={(e) => setPaidOnOverride(e.target.value || null)}
                className={inputCls}
                required
              />
            </label>
          </div>
          {paidOn !== todayPh && (
            <p className="text-xs text-amber-700 dark:text-amber-400">
              Entered late — counts on {paidOn} in the audit.
            </p>
          )}

          {hasAddons && (
            <div className="space-y-3 rounded-md border border-zinc-200 p-4 dark:border-zinc-700">
              <p className="text-xs text-zinc-500">
                <span className="font-medium text-zinc-700 dark:text-zinc-300">
                  Add-ons payment
                </span>{' '}
                — kept separate from the deposit. Leave blank if it&apos;s paid at the shop.
              </p>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block">
                  <span className={labelCls}>Add-ons amount paid</span>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    inputMode="decimal"
                    placeholder="0.00"
                    value={addonsAmountPaid}
                    onChange={(e) => setAddonsAmountPaid(e.target.value)}
                    className={inputCls}
                  />
                </label>
                <label className="block">
                  <span className={labelCls}>Add-ons payment method</span>
                  <select
                    value={addonsPaymentModeId}
                    onChange={(e) => setAddonsPaymentModeId(e.target.value)}
                    className={inputCls}
                  >
                    <option value="">None yet</option>
                    {paymentModes.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </div>
          )}
          <OverpaymentConfirm total={grandTotal} paid={totalPaid} />
        </section>

        {/* ── Notes ─────────────────────────────────────────────────── */}
        <section className={sectionCls}>
          <label className="block">
            <span className={headingCls}>Notes</span>
            <textarea
              name="notes"
              rows={3}
              placeholder="Special requests or internal notes (optional)"
              className={`${inputCls} mt-3 resize-y`}
            />
          </label>
        </section>
      </div>

      {/* ── Summary + Submit (sticky beside the form on wide screens) ──── */}
      <aside className="space-y-4 lg:sticky lg:top-6">
        <div className="rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
          <h2 className={`${headingCls} mb-3`}>Summary</h2>
          <dl className="space-y-1.5 text-sm">
            <Row label={selectedPkg?.name ?? 'No package yet'} value={peso(pkgPrice)} />
            {availableAddons
              .filter((a) => (selectedAddons[a.id] ?? 0) > 0)
              .map((a) => {
                const qty = selectedAddons[a.id] ?? 1;
                return (
                  <Row
                    key={a.id}
                    label={qty > 1 ? `${a.name} × ${qty}` : a.name}
                    value={peso(parseFloat(a.price) * qty)}
                  />
                );
              })}
            <div className="flex justify-between border-t border-zinc-200 pt-2 dark:border-zinc-700">
              <dt className="font-semibold text-zinc-900 dark:text-zinc-100">Total</dt>
              <dd className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                {peso(grandTotal)}
              </dd>
            </div>
            <Row label="Paid now" value={peso(totalPaid)} />
            <div className="flex justify-between">
              <dt className="text-zinc-600 dark:text-zinc-400">Balance due</dt>
              <dd
                className={`font-medium ${balance > 0 ? 'text-amber-700 dark:text-amber-400' : 'text-emerald-700 dark:text-emerald-400'}`}
              >
                {peso(balance)}
              </dd>
            </div>
          </dl>
          {selectedClient || createNewClient || startsAt ? (
            <p className="mt-3 border-t border-zinc-200 pt-3 text-xs text-zinc-500 dark:border-zinc-700">
              {createNewClient ? 'New client' : (selectedClient?.name ?? 'No client yet')}
              {startsAt && ` · ${fmtDay.format(startsAt)}, ${fmtTime.format(startsAt)}`}
            </p>
          ) : null}
        </div>

        {state && !state.ok && (
          <div
            ref={errorRef}
            role="alert"
            className={`rounded-md px-4 py-3 text-sm ${
              state.conflict
                ? 'border-2 border-yellow-300 bg-yellow-50 text-zinc-900 dark:border-yellow-300/70 dark:bg-yellow-300/10 dark:text-zinc-100'
                : 'bg-red-50 text-red-700 dark:bg-red-950/30 dark:text-red-400'
            }`}
          >
            {state.error}
          </div>
        )}

        <button
          type="submit"
          disabled={pending || packages.length === 0}
          className="w-full rounded-md bg-black px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-zinc-800 disabled:opacity-50 dark:bg-yellow-300 dark:text-black dark:hover:bg-yellow-200"
        >
          {pending ? 'Saving…' : 'Create booking'}
        </button>
      </aside>

      {/* Phones: what's picked + Create, always in reach (desktop has the sticky Summary). */}
      {selectedPkg && (
        <div className="fixed inset-x-0 bottom-0 z-20 border-t border-zinc-800 bg-black/95 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] text-white backdrop-blur lg:hidden">
          <div className="mx-auto flex w-full max-w-5xl items-center gap-3 px-4">
            <div className="min-w-0 flex-1">
              <p className="flex items-baseline gap-2">
                <span className="truncate text-sm font-semibold uppercase tracking-wide">
                  {selectedPkg.name}
                </span>
                <span className="shrink-0 text-sm font-semibold text-yellow-300">
                  {peso(grandTotal)}
                </span>
              </p>
              <p className="truncate text-xs text-zinc-300">
                {startsAt
                  ? `${fmtDay.format(startsAt)}, ${fmtTime.format(startsAt)}`
                  : 'Pick a time'}
                {' · '}
                {balance > 0 ? `Balance ${peso(balance)}` : 'Fully paid'}
              </p>
            </div>
            <button
              type="submit"
              disabled={pending}
              className="shrink-0 rounded-lg bg-yellow-300 px-4 py-2 text-sm font-semibold text-black hover:bg-yellow-200 disabled:opacity-50"
            >
              {pending ? 'Saving…' : 'Create'}
            </button>
          </div>
        </div>
      )}
    </form>
  );
}

// ── Client search ──────────────────────────────────────────────────────

const MAX_MATCHES = 8;

function ClientSearch({
  clients,
  onPick,
  onCreate,
}: {
  clients: Client[];
  onPick: (id: string) => void;
  onCreate: (name: string) => void;
}) {
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const digits = q.replace(/\D/g, '');
  const matches = q
    ? clients
        .filter(
          (c) =>
            c.name.toLowerCase().includes(q) ||
            (c.email?.toLowerCase().includes(q) ?? false) ||
            (digits.length >= 3 && (c.phone?.replace(/\D/g, '').includes(digits) ?? false)),
        )
        // Names that start with the query first, then a word that does, then the rest.
        .map((c) => {
          const name = c.name.toLowerCase();
          const rank = name.startsWith(q)
            ? 0
            : name.split(/\s+/).some((w) => w.startsWith(q))
              ? 1
              : 2;
          return { c, rank };
        })
        .sort((a, b) => a.rank - b.rank)
        .map(({ c }) => c)
        .slice(0, MAX_MATCHES)
    : [];

  return (
    <div>
      <label className="block">
        <span className={labelCls}>Existing client *</span>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            // Enter picks the only match instead of submitting the form.
            if (e.key === 'Enter') {
              e.preventDefault();
              if (matches.length === 1 && matches[0]) onPick(matches[0].id);
            }
          }}
          placeholder={`Search ${clients.length} clients by name, phone or email`}
          autoComplete="off"
          className={inputCls}
        />
      </label>
      {q && (
        <ul className="mt-1 divide-y divide-zinc-100 overflow-hidden rounded-md border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-700">
          {matches.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                onClick={() => onPick(c.id)}
                className="flex w-full items-baseline justify-between gap-3 px-3 py-2 text-left hover:bg-zinc-50 focus:bg-zinc-50 focus:outline-none dark:hover:bg-zinc-800/60 dark:focus:bg-zinc-800/60"
              >
                <span className="truncate text-sm text-zinc-900 dark:text-zinc-100">{c.name}</span>
                <span className="shrink-0 truncate text-xs text-zinc-500">
                  {realPhone(c.phone) ?? c.email ?? ''}
                </span>
              </button>
            </li>
          ))}
          <li>
            <button
              type="button"
              onClick={() => onCreate(query.trim())}
              className="w-full px-3 py-2 text-left text-sm text-blue-600 hover:bg-zinc-50 focus:bg-zinc-50 focus:outline-none dark:text-blue-400 dark:hover:bg-zinc-800/60 dark:focus:bg-zinc-800/60"
            >
              {matches.length === 0 ? 'No match — ' : ''}+ New client “{query.trim()}”
            </button>
          </li>
        </ul>
      )}
    </div>
  );
}

// ── Shared classes & small parts ───────────────────────────────────────

const sectionCls = 'space-y-4';
const chipCls =
  'rounded-full border border-zinc-300 px-2.5 py-0.5 text-xs font-medium text-zinc-700 hover:border-black hover:bg-yellow-300 hover:text-black dark:border-zinc-700 dark:text-zinc-300';

/** After a tap, bring the next section into view if it's below the fold (pointer only). */
function revealIfBelow(el: HTMLElement | null) {
  if (!el || el.getBoundingClientRect().top < window.innerHeight * 0.6) return;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  requestAnimationFrame(() =>
    el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' }),
  );
}

function ClockIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" className="mt-px size-3.5 shrink-0" aria-hidden="true">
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

function CheckIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" className="size-3" aria-hidden="true">
      <path
        d="M3.5 8.5l3 3 6-7"
        stroke="currentColor"
        strokeWidth="2.25"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
const headingCls = 'block text-sm font-semibold text-zinc-900 dark:text-zinc-100';
const labelCls = 'block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1';
const inputCls =
  'w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 placeholder-zinc-400 focus:border-zinc-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100';

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="truncate text-zinc-600 dark:text-zinc-400">{label}</dt>
      <dd className="shrink-0 text-zinc-800 dark:text-zinc-200">{value}</dd>
    </div>
  );
}

type FieldProps = React.InputHTMLAttributes<HTMLInputElement> & { label: string; name: string };

function Field({ label, name, ...props }: FieldProps) {
  return (
    <label className="block">
      <span className={labelCls}>{label}</span>
      <input name={name} className={inputCls} {...props} />
    </label>
  );
}
