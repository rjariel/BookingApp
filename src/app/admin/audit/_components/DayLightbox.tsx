'use client';

import { format, parseISO } from 'date-fns';
import Link from 'next/link';
import { type ReactNode, useEffect, useRef } from 'react';
import { auditDayStatus } from '@/lib/audit';
import type { AuditDay } from '@/lib/services/reports';
import { CashIncomeBlock, StaffEodBlock } from './DayCloseForms';
import { BookingPaymentList, ExpenseList, isLive, LiveBadge } from './DayParts';
import { EodOverride } from './EodOverride';
import {
  flagNote,
  fmt,
  fmtExpenses,
  fmtSigned,
  StatusPill,
  statusClasses,
  UI,
  varianceClasses,
} from './shared';

/**
 * One day's audit in a modal: expected vs reported cash, the day's money,
 * how expected cash is worked out, the EOD, and the detail lists.
 * Every figure comes from the month's audit data (getMonthlyAuditCalendar);
 * nothing is recalculated here. Staff never see expected cash or the variance.
 */
export function DayLightbox({
  day: d,
  today,
  isAdmin,
  onClose,
  onSaved,
}: {
  day: AuditDay;
  today: string;
  isAdmin: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    const handleClose = () => onCloseRef.current();
    dialog.addEventListener('close', handleClose);
    // No dialog.close() here: unmounting removes the dialog, and a close() in
    // cleanup fires a late 'close' event that would shut it again in dev.
    return () => dialog.removeEventListener('close', handleClose);
  }, []);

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
        if (e.target === e.currentTarget) e.currentTarget.close();
      }}
      className={`m-auto w-[calc(100%-2rem)] max-w-3xl max-h-[90dvh] overflow-hidden rounded-xl p-0 text-left shadow-xl backdrop:bg-slate-900/50 max-sm:m-0 max-sm:h-dvh max-sm:max-h-none max-sm:w-full max-sm:max-w-none max-sm:rounded-none ${UI.page}`}
    >
      <div className="flex max-h-[90dvh] flex-col max-sm:h-dvh max-sm:max-h-none">
        {/* Header */}
        <header className="flex items-start justify-between gap-3 border-b border-slate-200 bg-white px-5 py-4 dark:border-zinc-800 dark:bg-zinc-900">
          <div className="min-w-0">
            <h2 id={titleId} className={`text-lg font-semibold ${UI.heading}`}>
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
          </div>
          <button type="button" onClick={() => ref.current?.close()} className={UI.secondaryButton}>
            Close
          </button>
        </header>

        <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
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
              <Figure label="Cash received" value={fmt(d.cash)} detail="physical cash" />
              <Figure
                label="Non-cash received"
                value={fmt(d.nonCash)}
                detail={
                  d.nonCashByMode.length > 0
                    ? d.nonCashByMode.map((m) => `${m.mode} ${fmt(m.amount)}`).join(' · ')
                    : 'GCash and bank transfers'
                }
              />
              <Figure
                label="Expenses"
                value={fmtExpenses(d.expenses)}
                detail={
                  d.expenses > 0 ? `${fmt(d.cashExpenses)} paid in cash from the drawer` : undefined
                }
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
              <EodSection day={d} isAdmin={isAdmin} onSaved={onSaved} />
            </Card>
          )}

          {past && (
            <Card>
              <CashIncomeBlock day={d} onSaved={onSaved} />
            </Card>
          )}

          <Details title={`Bookings paid (${d.bookingPayments.length})`}>
            <BookingPaymentList date={d.date} items={d.bookingPayments} total={d.income} />
          </Details>

          <Details title={`Expenses (${d.expenseItems.length})`}>
            {d.expenseItems.length === 0 ? (
              <p className={`text-sm ${UI.muted}`}>No expenses recorded.</p>
            ) : (
              <>
                <ExpenseList
                  title="Paid in cash"
                  items={d.expenseItems.filter((e) => e.fromDrawer)}
                />
                <ExpenseList
                  title="Paid another way"
                  items={d.expenseItems.filter((e) => !e.fromDrawer)}
                />
              </>
            )}
          </Details>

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
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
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
        <div
          className={`col-span-2 rounded-lg px-3 py-2 sm:col-span-1 ${vc.soft} ${v === null ? '' : ''}`}
        >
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
            />
            <Step label="+ Cash payments" hint="physical cash" value={fmt(d.cash)} />
            {d.repayments > 0 && (
              <Step label="+ Staff advance repayments" value={fmt(d.repayments)} />
            )}
          </>
        )}
        <Step label="− Expenses paid in cash" value={fmtExpenses(d.cashExpenses)} />
        <Step label="− Withdrawals" value={fmtExpenses(d.withdrawals)} />
        {d.advancesOut > 0 && (
          <Step label="− Staff cash advances" value={fmtExpenses(d.advancesOut)} />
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
          GCash and bank transfers {fmt(d.nonCash)}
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
}: {
  label: string;
  value: string;
  detail?: string;
  strong?: boolean;
}) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-2">
      <div className="min-w-0">
        <dt className={strong ? `font-semibold ${UI.heading}` : UI.muted}>{label}</dt>
        {detail && <dd className={`mt-0.5 truncate text-xs ${UI.muted}`}>{detail}</dd>}
      </div>
      <dd
        className={`shrink-0 tabular-nums ${strong ? 'text-base font-semibold' : 'font-medium'} ${UI.heading}`}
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
}: {
  label: string;
  value: string;
  hint?: string;
  total?: boolean;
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
      <dd className={`tabular-nums ${total ? 'font-semibold' : 'font-medium'} ${UI.heading}`}>
        {value}
      </dd>
    </div>
  );
}
