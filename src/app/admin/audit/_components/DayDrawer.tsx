'use client';

import { format, parseISO } from 'date-fns';
import Link from 'next/link';
import { type ReactNode, useEffect, useRef } from 'react';
import { DailyClosing } from '@/app/admin/finances/_components/DailyClosing';
import { auditDayStatus } from '@/lib/audit';
import type { AuditDay } from '@/lib/services/reports';
import { CashIncomeBlock, StaffEodBlock } from './DayCloseForms';
import { BookingPaymentList, isLive, LiveBadge } from './DayParts';
import { DayTransactions } from './DayTransactions';
import { EodOverride } from './EodOverride';
import {
  FIN,
  flagNote,
  fmt,
  fmtExpenses,
  fmtSigned,
  NON_CASH_LABEL,
  StatusPill,
  statusClasses,
  UI,
  varianceClasses,
} from './shared';

/** True when it's fine to leave: nothing typed, no form open any more, or the user agrees. */
function canLeave(dirty: boolean, drawer: HTMLElement | null): boolean {
  if (!dirty || !drawer?.querySelector('form')) return true;
  return window.confirm('You have changes that aren’t saved. Discard them?');
}

/**
 * One day's audit in a drawer that slides in from the right (full screen on
 * phones): expected vs reported cash, the day's money, how expected cash is
 * worked out, the EOD, and every transaction. Previous / Next move between the
 * month's days without closing it. Every figure comes from the month's audit
 * data (getMonthlyAuditCalendar); nothing is recalculated here. Staff never see
 * expected cash, the variance or net sales.
 */
export function DayDrawer({
  day: d,
  today,
  isAdmin,
  onClose,
  onSaved,
  onPrev,
  onNext,
}: {
  day: AuditDay;
  today: string;
  isAdmin: boolean;
  onClose: () => void;
  onSaved: () => void;
  /** Open the previous / next day of the month; null on the month's first / last day. */
  onPrev: (() => void) | null;
  onNext: (() => void) | null;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  // Set when the user types in one of the drawer's forms; cleared on save and on a new day.
  const dirty = useRef(false);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    const handleClose = () => onCloseRef.current();
    // Esc: keep the drawer open if a form has unsaved input and the user says so.
    const handleCancel = (e: Event) => {
      if (!canLeave(dirty.current, dialog)) e.preventDefault();
    };
    dialog.addEventListener('close', handleClose);
    dialog.addEventListener('cancel', handleCancel);
    // No dialog.close() here: unmounting removes the dialog, and a close() in
    // cleanup fires a late 'close' event that would shut it again in dev.
    return () => {
      dialog.removeEventListener('close', handleClose);
      dialog.removeEventListener('cancel', handleCancel);
    };
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new day starts clean
  useEffect(() => {
    dirty.current = false;
  }, [d.date]);

  const confirmDiscard = () => canLeave(dirty.current, ref.current);

  const close = () => {
    if (confirmDiscard()) ref.current?.close();
  };
  const go = (to: (() => void) | null) => {
    if (to && confirmDiscard()) to();
  };
  const saved = () => {
    dirty.current = false;
    onSaved();
  };

  const status = auditDayStatus(d, today);
  const live = isLive(d, today);
  const past = d.date <= today;
  const titleId = `audit-day-${d.date}`;

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: backdrop click is a mouse shortcut; Esc and the Close button cover the keyboard
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
      className={`audit-drawer my-0 mr-0 ml-auto h-dvh max-h-none w-full max-w-none overflow-hidden border-0 p-0 text-left shadow-2xl backdrop:bg-slate-900/30 sm:w-[460px] sm:border-l sm:border-slate-200 dark:sm:border-zinc-800 ${UI.page}`}
    >
      <div className="flex h-dvh flex-col">
        {/* Header */}
        <header className="border-b border-slate-200 bg-white px-4 py-3 dark:border-zinc-800 dark:bg-zinc-900">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              <NavButton label="Previous day" onClick={onPrev ? () => go(onPrev) : null}>
                ‹
              </NavButton>
              <NavButton label="Next day" onClick={onNext ? () => go(onNext) : null}>
                ›
              </NavButton>
            </div>
            <button type="button" onClick={close} className={UI.secondaryButton}>
              Close
            </button>
          </div>
          <h2 id={titleId} className={`mt-2 text-lg font-semibold ${UI.heading}`}>
            {format(parseISO(d.date), 'EEEE, MMMM d, yyyy')}
          </h2>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            {live ? <LiveBadge /> : <StatusPill status={status} />}
            {live && (
              <span className={`text-xs ${UI.muted}`}>
                figures so far, final once the EOD is filed
              </span>
            )}
          </div>
        </header>

        <div
          key={d.date}
          onInput={() => {
            dirty.current = true;
          }}
          className="flex-1 space-y-4 overflow-y-auto overscroll-contain p-4"
        >
          {past && (
            <section aria-label="Daily Closing" className="space-y-2">
              <h3 className="text-xs font-medium uppercase tracking-wide text-zinc-500">
                Daily Closing
              </h3>
              <DailyClosing key={d.date} date={d.date} onChanged={saved} compact />
            </section>
          )}

          {past && <CashCheck day={d} status={status} isAdmin={isAdmin} />}

          <Card title="Money in and out">
            <dl className="divide-y divide-slate-100 text-sm dark:divide-zinc-800">
              <Figure
                label="Booking payments"
                value={fmt(d.income)}
                detail={
                  d.fromEarlier >= 0.01 ? `incl. ${fmt(d.fromEarlier)} paid in advance` : undefined
                }
              />
              {d.heldForLater >= 0.01 && (
                <Figure
                  label="Advance for later sessions"
                  value={fmt(d.heldForLater)}
                  detail="counts on the session day"
                />
              )}
              <Figure
                label="Cash received"
                value={fmt(d.cash)}
                detail="physical cash, goes in the drawer"
                tone={d.cash ? FIN.income : undefined}
              />
              <Figure
                label={`${NON_CASH_LABEL} received`}
                value={fmt(d.nonCash)}
                detail={
                  d.nonCashByMode.length > 0
                    ? d.nonCashByMode.map((m) => `${m.mode} ${fmt(m.amount)}`).join(' · ')
                    : 'not in the drawer'
                }
                tone={d.nonCash ? FIN.bank : undefined}
              />
              <Figure
                label="Expenses"
                value={fmtExpenses(d.expenses)}
                detail={
                  d.expenses > 0 ? `${fmt(d.cashExpenses)} paid in cash from the drawer` : undefined
                }
                tone={d.expenses ? FIN.expense : undefined}
              />
              {isAdmin && (
                <Figure
                  label="Net sales"
                  value={fmt(d.income - d.expenses)}
                  detail="booking payments − expenses"
                  strong
                />
              )}
            </dl>
          </Card>

          {past && <Reconciliation day={d} isAdmin={isAdmin} />}

          {past && (
            <Card title="End-of-day count">
              <EodSection day={d} isAdmin={isAdmin} onSaved={saved} />
            </Card>
          )}

          {past && (
            <Card>
              <CashIncomeBlock day={d} onSaved={saved} />
            </Card>
          )}

          <Card title="Transactions">
            <DayTransactions day={d} />
          </Card>

          {d.bookingPayments.length > 0 && (
            <Details title={`Booking details (${d.bookingPayments.length})`}>
              <BookingPaymentList date={d.date} items={d.bookingPayments} total={d.income} />
            </Details>
          )}

          {d.overpayments.length > 0 && (
            <Card title="Overpaid bookings">
              <ul className="divide-y divide-slate-100 text-sm dark:divide-zinc-800">
                {d.overpayments.map((o) => (
                  <li key={o.bookingId} className="flex items-center justify-between gap-4 py-1.5">
                    <Link
                      href={`/admin/bookings/${o.bookingId}`}
                      className={`underline underline-offset-2 ${UI.heading}`}
                    >
                      {o.client}
                    </Link>
                    <span className={`font-medium ${statusClasses('missing').text}`}>
                      +{fmt(o.amount)}
                    </span>
                  </li>
                ))}
              </ul>
              <p className={`mt-1 text-xs ${UI.muted}`}>
                Collected more than the booking total (e.g. a tip). Open the booking for the reason.
              </p>
            </Card>
          )}
        </div>
      </div>
    </dialog>
  );
}

function NavButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: (() => void) | null;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick ?? undefined}
      disabled={!onClick}
      className={`flex size-8 items-center justify-center rounded-md border border-slate-300 text-lg leading-none hover:bg-slate-50 disabled:opacity-40 disabled:hover:bg-transparent dark:border-zinc-700 dark:hover:bg-zinc-800 ${UI.heading}`}
    >
      <span aria-hidden="true">{children}</span>
    </button>
  );
}

/** Expected vs reported, side by side, with the variance large. Admin sees all three. */
function CashCheck({
  day: d,
  status,
  isAdmin,
}: {
  day: AuditDay;
  status: ReturnType<typeof auditDayStatus>;
  isAdmin: boolean;
}) {
  const reported = d.reported;
  const waiting = statusClasses(status === 'missing' ? 'missing' : 'pending');

  if (!isAdmin) {
    // Staff count the drawer blind: their count and the day's status only.
    return (
      <div className={`${UI.card} p-4`}>
        <p className={`text-xs font-medium uppercase tracking-wide ${UI.muted}`}>Reported cash</p>
        <p
          className={`mt-1 text-2xl font-semibold tabular-nums ${reported === null ? waiting.text : UI.heading}`}
        >
          {reported === null ? 'Not filed yet' : fmt(reported)}
        </p>
        {status === 'flagged' && (
          <p className={`mt-1 text-xs ${statusClasses('flagged').text}`}>
            An admin will review this day’s count.
          </p>
        )}
      </div>
    );
  }

  const v = d.variance;
  const vc = v === null ? waiting : varianceClasses(v);
  return (
    <div className={`${UI.card} p-4`}>
      <div className="grid grid-cols-2 gap-x-4 gap-y-2">
        <BigFigure
          label="Expected cash"
          value={d.expectedCash === null ? '—' : fmt(d.expectedCash)}
          hint="from the records"
        />
        <BigFigure
          label="Reported cash"
          value={reported === null ? 'Not filed' : fmt(reported)}
          hint="staff count"
          tone={reported === null ? waiting.text : undefined}
        />
        <div className={`col-span-2 rounded-lg px-3 py-2 ${vc.soft}`}>
          <p className={`text-xs font-medium uppercase tracking-wide ${UI.muted}`}>Variance</p>
          <p className={`mt-0.5 text-2xl font-semibold tabular-nums ${vc.text}`}>
            {v === null ? '—' : fmtSigned(v)}
          </p>
          <p className={`text-xs ${vc.text}`}>
            {v === null
              ? d.expectedCash === null
                ? 'Nothing earlier to check against'
                : status === 'missing'
                  ? 'No EOD filed'
                  : 'Waiting for the EOD'
              : Math.abs(v) < 0.005
                ? 'Balanced'
                : v > 0
                  ? 'More cash than expected'
                  : 'Less cash than expected'}
          </p>
        </div>
      </div>
      {status === 'flagged' && v !== null && (
        <p className={`mt-3 text-xs ${UI.muted}`}>{flagNote(v)}</p>
      )}
    </div>
  );
}

/** How expected cash is worked out (admin), or the day's cash movements (staff). */
function Reconciliation({ day: d, isAdmin }: { day: AuditDay; isAdmin: boolean }) {
  const otherExpenses = d.expenses - d.cashExpenses;
  return (
    <Card title={isAdmin ? 'How expected cash is worked out' : 'Cash movements'}>
      <dl className="text-sm">
        {isAdmin && (
          <>
            <Step
              label="Start of day"
              hint={d.date.endsWith('-01') ? 'opening count' : 'previous EOD'}
              value={d.startCash === null ? '—' : fmt(d.startCash)}
              tone={FIN.balance}
            />
            <Step
              label="+ Cash payments"
              hint="physical cash"
              value={fmt(d.cash)}
              tone={d.cash ? FIN.income : undefined}
            />
            {d.repayments > 0 && (
              <Step
                label="+ Staff advance repayments"
                value={fmt(d.repayments)}
                tone={FIN.income}
              />
            )}
          </>
        )}
        <Step
          label="− Expenses paid in cash"
          value={fmtExpenses(d.cashExpenses)}
          tone={d.cashExpenses ? FIN.expense : undefined}
        />
        <Step
          label="− Withdrawals"
          value={fmtExpenses(d.withdrawals)}
          tone={d.withdrawals ? FIN.withdrawal : undefined}
        />
        {d.advancesOut > 0 && (
          <Step
            label="− Staff cash advances"
            value={fmtExpenses(d.advancesOut)}
            tone={FIN.salary}
          />
        )}
        {isAdmin && (
          <Step
            label="= Expected cash"
            value={d.expectedCash === null ? '—' : fmt(d.expectedCash)}
            total
          />
        )}
      </dl>
      <div
        className={`mt-3 rounded-md bg-slate-50 px-3 py-2 text-xs dark:bg-zinc-800/60 ${UI.muted}`}
      >
        <p className="font-medium">Not in the drawer</p>
        <p>
          {NON_CASH_LABEL} <span className={d.nonCash ? FIN.bank : ''}>{fmt(d.nonCash)}</span>
          {otherExpenses >= 0.01 && <> · expenses paid another way {fmt(otherExpenses)}</>}
        </p>
      </div>
    </Card>
  );
}

function EodSection({
  day: d,
  isAdmin,
  onSaved,
}: {
  day: AuditDay;
  isAdmin: boolean;
  onSaved: () => void;
}) {
  return (
    <div className="space-y-3 text-sm">
      {d.eodFilings.length > 0 && (
        <ul className="space-y-2">
          {d.eodFilings.map((f) => (
            <li key={f.filedAt}>
              <p className={UI.heading}>
                Filed by <span className="font-medium">{f.staffName ?? 'Unknown'}</span>
                <span className={UI.muted}> · {format(parseISO(f.filedAt), 'MMM d, h:mm a')}</span>
              </p>
              {f.notes && <p className={`text-xs ${UI.muted}`}>“{f.notes}”</p>}
            </li>
          ))}
        </ul>
      )}
      {isAdmin ? (
        // Admins confirm, correct or file the count; a reason is required and the day locks.
        <EodOverride
          key={d.date}
          date={d.date}
          reported={d.reported}
          expected={d.expectedCash}
          edit={d.eodEdit}
          onSaved={onSaved}
        />
      ) : (
        <StaffEodBlock day={d} onSaved={onSaved} />
      )}
    </div>
  );
}

function Card({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className={`${UI.card} p-4`}>
      {title && (
        <h3 className={`mb-2 text-xs font-semibold uppercase tracking-wide ${UI.muted}`}>
          {title}
        </h3>
      )}
      {children}
    </section>
  );
}

function Details({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className={`${UI.card} group`}>
      <summary
        className={`flex cursor-pointer list-none items-center justify-between px-4 py-3 text-sm font-medium ${UI.heading}`}
      >
        {title}
        <span className={`text-xs ${UI.muted} group-open:hidden`}>Show</span>
        <span className={`hidden text-xs ${UI.muted} group-open:inline`}>Hide</span>
      </summary>
      <div className="border-t border-slate-100 px-4 py-3 dark:border-zinc-800">{children}</div>
    </details>
  );
}

function BigFigure({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: string;
}) {
  return (
    <div className="px-1 py-2">
      <p className={`text-xs font-medium uppercase tracking-wide ${UI.muted}`}>{label}</p>
      <p className={`mt-0.5 text-2xl font-semibold tabular-nums ${tone ?? UI.heading}`}>{value}</p>
      {hint && <p className={`text-xs ${UI.muted}`}>{hint}</p>}
    </div>
  );
}

function Figure({
  label,
  value,
  detail,
  strong,
  tone,
}: {
  label: string;
  value: string;
  detail?: string;
  strong?: boolean;
  /** Colour class for the amount (FIN). */
  tone?: string;
}) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-2">
      <div className="min-w-0">
        <dt className={strong ? `font-semibold ${UI.heading}` : UI.muted}>{label}</dt>
        {detail && <dd className={`mt-0.5 truncate text-xs ${UI.muted}`}>{detail}</dd>}
      </div>
      <dd
        className={`shrink-0 tabular-nums ${strong ? 'text-base font-semibold' : 'font-medium'} ${tone ?? UI.heading}`}
      >
        {value}
      </dd>
    </div>
  );
}

function Step({
  label,
  value,
  hint,
  total,
  tone,
}: {
  label: string;
  value: string;
  hint?: string;
  total?: boolean;
  /** Colour class for the amount (FIN). */
  tone?: string;
}) {
  return (
    <div
      className={`flex items-center justify-between gap-4 py-1 ${
        total ? 'mt-1 border-t border-slate-200 pt-2 dark:border-zinc-700' : ''
      }`}
    >
      <dt className={total ? `font-semibold ${UI.heading}` : UI.muted}>
        {label}
        {hint && <span className="ml-1.5 text-xs opacity-80">{hint}</span>}
      </dt>
      <dd
        className={`tabular-nums ${total ? 'font-semibold' : 'font-medium'} ${tone ?? UI.heading}`}
      >
        {value}
      </dd>
    </div>
  );
}
