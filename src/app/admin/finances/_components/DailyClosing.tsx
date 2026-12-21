'use client';

import { format, parseISO } from 'date-fns';
import Link from 'next/link';
import { type ReactNode, useCallback, useEffect, useId, useState, useTransition } from 'react';
import {
  type CalendarClosingStatus,
  CLOSING_STATUS_LABELS,
  type ClosingIssue,
  type ClosingSnapshot,
} from '@/lib/daily-closing';
import { PH_TIMEZONE } from '@/lib/timezone';
import {
  type ClosingView,
  getDailyClosing,
  recheckDailyClosings,
  reviewDailyClosing,
  setClosingTolerance,
  submitDailyClosing,
} from '../closing-actions';

const peso = (v: number) =>
  `${v < 0 ? '−' : ''}₱${Math.abs(v).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const signed = (v: number) =>
  Math.abs(v) < 0.005 ? peso(0) : `${v > 0 ? '+' : '−'}${peso(Math.abs(v))}`;
const when = (iso: string) =>
  new Date(iso).toLocaleString('en-PH', {
    timeZone: PH_TIMEZONE,
    dateStyle: 'medium',
    timeStyle: 'short',
  });

/** Daily Closing status colours: green approved, orange review, grey not submitted, red blocked. */
export const CLOSING_TONE: Record<
  CalendarClosingStatus,
  { dot: string; pill: string; border: string; text: string }
> = {
  approved: {
    text: 'text-[#16A36A]',
    dot: 'bg-[#16A36A]',
    pill: 'bg-[#16A36A]/10 text-[#16A36A]',
    border: 'border-[#16A36A]/50',
  },
  needs_review: {
    text: 'text-[#C2620A] dark:text-[#F0953F]',
    dot: 'bg-[#EA7A12]',
    pill: 'bg-[#EA7A12]/10 text-[#C2620A] dark:text-[#F0953F]',
    border: 'border-[#EA7A12]/60',
  },
  rejected: {
    text: 'text-[#C2620A] dark:text-[#F0953F]',
    dot: 'bg-[#EA7A12]',
    pill: 'bg-[#EA7A12]/10 text-[#C2620A] dark:text-[#F0953F]',
    border: 'border-[#EA7A12]/60 border-dashed',
  },
  blocked: {
    text: 'text-[#D94848]',
    dot: 'bg-[#D94848]',
    pill: 'bg-[#D94848]/10 text-[#D94848]',
    border: 'border-[#D94848]/60 border-dashed',
  },
  not_submitted: {
    text: 'text-slate-600 dark:text-zinc-300',
    dot: 'bg-slate-400 dark:bg-zinc-500',
    pill: 'bg-slate-100 text-slate-600 dark:bg-zinc-800 dark:text-zinc-300',
    border: 'border-slate-300 dark:border-zinc-700',
  },
  quiet: {
    text: 'text-slate-500 dark:text-zinc-400',
    dot: 'bg-slate-200 dark:bg-zinc-700',
    pill: 'bg-slate-100 text-slate-500 dark:bg-zinc-800 dark:text-zinc-400',
    border: 'border-slate-200 dark:border-zinc-800',
  },
};

export function ClosingPill({ status }: { status: CalendarClosingStatus }) {
  const t = CLOSING_TONE[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${t.pill}`}
    >
      <span className={`size-1.5 rounded-full ${t.dot}`} aria-hidden="true" />
      {CLOSING_STATUS_LABELS[status]}
    </span>
  );
}

const CARD =
  'rounded-lg border border-slate-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900';
const H = 'text-[#172B4D] dark:text-zinc-100';
const MUTED = 'text-[#64748B] dark:text-zinc-400';
const BTN_PRIMARY =
  'rounded-md bg-[#172B4D] px-4 py-2 text-sm font-semibold text-white hover:bg-[#172B4D]/90 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300';
const BTN_SECONDARY =
  'rounded-md border border-slate-300 px-3 py-1.5 text-sm font-medium text-[#172B4D] hover:bg-slate-50 disabled:opacity-50 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800';
const INPUT =
  'w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-zinc-900 focus:border-zinc-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100';

function Card({
  title,
  children,
  aside,
}: {
  title?: string;
  children: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <section className={CARD}>
      {(title || aside) && (
        <div className="mb-2 flex items-center justify-between gap-2">
          {title && <h3 className={`text-sm font-semibold ${H}`}>{title}</h3>}
          {aside}
        </div>
      )}
      {children}
    </section>
  );
}

function Row({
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
  tone?: string;
}) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5">
      <dt className={`text-sm ${MUTED}`}>
        {label}
        {detail && <span className="block text-xs">{detail}</span>}
      </dt>
      <dd
        className={`text-right text-sm tabular-nums ${strong ? 'font-semibold' : 'font-medium'} ${tone ?? H}`}
      >
        {value}
      </dd>
    </div>
  );
}

/**
 * The Daily Closing split into pieces, for a page that lays them out itself
 * (the Audit day drawer). `meta`, `actions` and `history` are null when empty.
 */
export type ClosingParts = {
  status: CalendarClosingStatus;
  /** Submitted by …, cleared automatically / approved / sent back by …. */
  meta: ReactNode;
  /** What needs doing: submit, changes since submitting, failed checks, the admin review. */
  actions: ReactNode;
  history: ReactNode;
  historyCount: number;
};

/** Loads and shows one day's Daily Closing. Used in Finance and in the Audit day drawer. */
export function DailyClosing({
  date,
  onChanged,
  showSettings = false,
  children,
}: {
  date: string;
  /** Called after a submit or review, e.g. to refresh the Audit calendar. */
  onChanged?: () => void;
  /** Admin tolerance setting (Finance tab only). */
  showSettings?: boolean;
  /**
   * Lay the closing out yourself (Audit drawer): called with its parts, or with
   * null and a message while it loads or if it can't.
   */
  children?: (parts: ClosingParts | null, message: string | null) => ReactNode;
}) {
  const [view, setView] = useState<ClosingView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reload is a refetch trigger
  useEffect(() => {
    let live = true;
    setError(null);
    getDailyClosing(date)
      .then((r) => {
        if (!live) return;
        if (r.ok) setView(r.data);
        else setError(r.error);
      })
      .catch(() => live && setError('Could not load Daily Closing. Try again.'));
    return () => {
      live = false;
    };
  }, [date, reload]);

  const changed = useCallback(() => {
    setReload((n) => n + 1);
    onChanged?.();
  }, [onChanged]);

  if (error) {
    if (children) return children(null, error);
    return (
      <p role="alert" className="text-sm text-red-600 dark:text-red-400">
        {error}
      </p>
    );
  }
  if (!view || view.date !== date) {
    if (children) return children(null, 'Checking the day…');
    return <p className={`text-sm ${MUTED}`}>Checking the day…</p>;
  }
  return (
    <ClosingBody view={view} onChanged={changed} showSettings={showSettings} render={children} />
  );
}

function ClosingBody({
  view: v,
  onChanged,
  showSettings,
  render,
}: {
  view: ClosingView;
  onChanged: () => void;
  showSettings: boolean;
  render?: (parts: ClosingParts, message: null) => ReactNode;
}) {
  const c = v.closing;
  const status: CalendarClosingStatus = c
    ? c.status
    : v.outcome === 'blocked' &&
        v.live.issues.some((i) => i.level === 'critical' && !i.prerequisite)
      ? 'blocked'
      : 'not_submitted';
  // A submitted closing shows what was submitted; otherwise the live figures.
  const shown = c && c.status !== 'rejected' ? c.snapshot : v.live;

  if (render) {
    const failed =
      c && c.status !== 'rejected' ? c.snapshot.issues.filter((i) => i.level !== 'info') : [];
    const actions = (
      <>
        {(!c || c.status === 'rejected') && <LiveStatus view={v} onChanged={onChanged} />}
        {c && c.changes.length > 0 && (
          <ChangedSince closing={c} isAdmin={v.isAdmin} onChanged={onChanged} />
        )}
        {failed.length > 0 && (
          <IssueList
            issues={failed}
            title={c?.snapshot.recheckedAt ? 'Checks after correction' : 'Checks at submission'}
          />
        )}
        {c && c.status === 'needs_review' && v.isAdmin && (
          <ReviewForm
            closingId={c.id}
            own={c.own}
            issues={c.snapshot.issues}
            onChanged={onChanged}
          />
        )}
        {c && c.status === 'needs_review' && !v.isAdmin && (
          <p className={`text-sm ${MUTED}`}>Submitted. An admin will review it.</p>
        )}
      </>
    );
    const hasActions =
      !c ||
      c.status === 'rejected' ||
      c.changes.length > 0 ||
      failed.length > 0 ||
      c.status === 'needs_review';
    return render(
      {
        status,
        meta: c ? <ClosingMeta closing={c} /> : null,
        actions: hasActions ? actions : null,
        history: v.history.length > 0 ? <HistoryList history={v.history} /> : null,
        historyCount: v.history.length,
      },
      null,
    );
  }

  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className={`text-xs uppercase tracking-wide ${MUTED}`}>Business date</p>
            <p className={`text-base font-semibold ${H}`}>
              {format(parseISO(v.date), 'EEEE, MMMM d, yyyy')}
            </p>
          </div>
          <ClosingPill status={status} />
        </div>
        {c && (
          <div className="mt-3">
            <ClosingMeta closing={c} />
          </div>
        )}
      </Card>

      {(!c || c.status === 'rejected') && <LiveStatus view={v} onChanged={onChanged} />}

      {c && c.changes.length > 0 && (
        <ChangedSince closing={c} isAdmin={v.isAdmin} onChanged={onChanged} />
      )}

      <Summary
        snap={shown}
        isAdmin={v.isAdmin}
        heading={
          c && c.status !== 'rejected'
            ? c.snapshot.recheckedAt
              ? 'After correction'
              : 'As submitted'
            : 'Today’s figures'
        }
      />

      {c && c.status !== 'rejected' && (
        <IssueList
          issues={c.snapshot.issues}
          title={c.snapshot.recheckedAt ? 'Checks after correction' : 'Checks at submission'}
        />
      )}

      {c && c.status === 'needs_review' && v.isAdmin && (
        <ReviewForm closingId={c.id} own={c.own} issues={c.snapshot.issues} onChanged={onChanged} />
      )}
      {c && c.status === 'needs_review' && !v.isAdmin && (
        <p className={`text-sm ${MUTED}`}>Submitted. An admin will review it.</p>
      )}

      {v.history.length > 0 && (
        <Card title="Review history">
          <HistoryList history={v.history} />
        </Card>
      )}

      {showSettings && v.isAdmin && <ToleranceSetting value={v.tolerance} onChanged={onChanged} />}
    </div>
  );
}

type Closing = NonNullable<ClosingView['closing']>;

/** Who submitted the closing and how it was decided. */
function ClosingMeta({ closing: c }: { closing: Closing }) {
  return (
    <dl className={`space-y-0.5 text-xs ${MUTED}`}>
      <div>
        Submitted by <span className={H}>{c.submittedBy ?? '—'}</span> · {when(c.submittedAt)}
        {c.submitNote && <> · “{c.submitNote}”</>}
      </div>
      {c.status === 'approved' && c.autoApproved && (
        <div>Cleared automatically: every check passed.</div>
      )}
      {c.reviewedAt && (
        <div>
          {c.status === 'approved' ? 'Approved' : 'Sent back'} by{' '}
          <span className={H}>{c.reviewedBy ?? '—'}</span> · {when(c.reviewedAt)}
          {c.reviewNote && <> · “{c.reviewNote}”</>}
        </div>
      )}
    </dl>
  );
}

/** Records that changed after the closing was submitted; admins can recheck a waiting one. */
function ChangedSince({
  closing: c,
  isAdmin,
  onChanged,
}: {
  closing: Closing;
  isAdmin: boolean;
  onChanged: () => void;
}) {
  return (
    <Card title="Changed since it was submitted">
      <p className={`mb-2 text-xs ${MUTED}`}>
        Records for this day changed after the figures below were saved (a later edit or a late
        entry).
      </p>
      <dl className="divide-y divide-slate-100 dark:divide-zinc-800">
        {c.changes.map((ch) => (
          <Row
            key={ch.label}
            label={ch.label}
            value={`${ch.from === null ? '—' : peso(ch.from)} → ${ch.to === null ? '—' : peso(ch.to)}`}
          />
        ))}
      </dl>
      {isAdmin && c.status === 'needs_review' && (
        <RecheckButton own={c.own} onChanged={onChanged} />
      )}
    </Card>
  );
}

function HistoryList({ history }: { history: ClosingView['history'] }) {
  return (
    <ol className="space-y-1 text-xs">
      {history.map((h) => (
        <li key={`${h.at}-${h.action}`} className={MUTED}>
          <span className={H}>{HISTORY_LABEL[h.action] ?? h.action}</span> · {h.actor ?? 'System'} ·{' '}
          {when(h.at)}
          {h.note && <> · “{h.note}”</>}
          {h.changes.length > 0 && (
            <span className="block">
              {h.changes
                .map(
                  (ch) =>
                    `${ch.label} ${ch.from === null ? '—' : peso(ch.from)} → ${ch.to === null ? '—' : peso(ch.to)}`,
                )
                .join(' · ')}
            </span>
          )}
        </li>
      ))}
    </ol>
  );
}

/** Admin: replace the saved figures of the waiting closing with today's records. */
function RecheckButton({ own, onChanged }: { own: boolean; onChanged: () => void }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="mt-3 flex flex-wrap items-center gap-3">
      <button
        type="button"
        disabled={pending}
        onClick={() =>
          start(async () => {
            setError(null);
            const r = await recheckDailyClosings();
            if (r.ok) onChanged();
            else setError(r.error);
          })
        }
        className="rounded-md bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white hover:opacity-80 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
      >
        {pending ? 'Checking…' : 'Check again with current records'}
      </button>
      <span className={`text-xs ${MUTED}`}>
        {own
          ? 'Updates the figures below. Another admin still has to approve it.'
          : 'Updates the figures below. If every check passes, the closing is approved.'}
      </span>
      {error && (
        <span role="alert" className="text-xs text-red-600 dark:text-red-400">
          {error}
        </span>
      )}
    </div>
  );
}

const HISTORY_LABEL: Record<string, string> = {
  closing_submitted: 'Submitted',
  closing_resubmitted: 'Submitted again',
  closing_rechecked: 'Checked again with current records',
  closing_auto_approved: 'Cleared automatically',
  closing_approved: 'Approved by admin',
  closing_rejected: 'Sent back to staff',
};

/** Not yet submitted (or sent back): the live checks and the Submit button. */
function LiveStatus({ view: v, onChanged }: { view: ClosingView; onChanged: () => void }) {
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const noteId = useId();
  const critical = v.live.issues.filter((i) => i.level === 'critical');
  const review = v.live.issues.filter((i) => i.level === 'review');

  const submit = () => {
    setError(null);
    const fd = new FormData();
    fd.set('date', v.date);
    if (note.trim()) fd.set('note', note.trim());
    start(async () => {
      const r = await submitDailyClosing(fd);
      if (!r.ok) {
        setError(r.error);
        return;
      }
      setDone(
        r.data.status === 'approved'
          ? 'Submitted and cleared automatically.'
          : 'Submitted. It now waits for an admin to review.',
      );
      onChanged();
    });
  };

  return (
    <section
      className={`rounded-lg border p-4 ${
        v.outcome === 'clear'
          ? 'border-[#16A36A]/40 bg-[#16A36A]/5'
          : v.outcome === 'review'
            ? 'border-[#EA7A12]/50 bg-[#EA7A12]/5'
            : 'border-[#D94848]/50 bg-[#D94848]/5'
      }`}
    >
      {v.closing?.status === 'rejected' && (
        <p className="mb-2 text-sm font-medium text-[#C2620A] dark:text-[#F0953F]">
          An admin sent this closing back. Fix what they noted, then submit again.
        </p>
      )}
      <h3 className={`text-sm font-semibold ${H}`}>
        {v.outcome === 'clear'
          ? '✓ All checks passed'
          : v.outcome === 'review'
            ? 'Ready to submit: an admin will review it'
            : 'Can’t submit yet'}
      </h3>
      <p className={`mt-0.5 text-sm ${MUTED}`}>
        {v.outcome === 'clear'
          ? 'Submit and it’s cleared automatically.'
          : v.outcome === 'review'
            ? 'Nothing blocks you. These go to an admin with your closing:'
            : 'Fix these first:'}
      </p>

      {critical.length > 0 && <IssueItems issues={critical} />}
      {v.outcome !== 'blocked' && review.length > 0 && <IssueItems issues={review} />}

      {v.canSubmit && (
        <div className="mt-3 space-y-2">
          <label htmlFor={noteId} className="block">
            <span className={`mb-1 block text-xs ${MUTED}`}>Note for the admin (optional)</span>
            <input
              id={noteId}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={500}
              placeholder={v.outcome === 'review' ? 'e.g. ₱3 short, change given to a client' : ''}
              className={INPUT}
            />
          </label>
          <button type="button" onClick={submit} disabled={busy} className={BTN_PRIMARY}>
            {busy ? 'Submitting…' : 'Submit Daily Closing'}
          </button>
        </div>
      )}
      {!v.canSubmit && v.outcome === 'blocked' && (
        <button type="button" disabled className={`mt-3 ${BTN_PRIMARY}`}>
          Submit Daily Closing
        </button>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
      {done && (
        <p role="status" className="mt-2 text-sm text-[#16A36A]">
          {done}
        </p>
      )}
      {v.live.issues.some((i) => i.level === 'info') && (
        <details className="mt-3 text-sm">
          <summary className={`cursor-pointer ${MUTED}`}>Notes (don’t affect the closing)</summary>
          <IssueItems issues={v.live.issues.filter((i) => i.level === 'info')} />
        </details>
      )}
    </section>
  );
}

function IssueItems({ issues }: { issues: ClosingIssue[] }) {
  return (
    <ul className="mt-2 space-y-2">
      {issues.map((i) => (
        <li key={i.code} className="text-sm">
          <p className={`font-medium ${i.level === 'critical' ? 'text-[#D94848]' : H}`}>
            {i.level === 'critical' ? '✕ ' : i.level === 'review' ? '! ' : ''}
            {i.title}
          </p>
          <p className={MUTED}>{i.detail}</p>
          {i.adminDetail && <p className={`text-xs ${H}`}>{i.adminDetail}</p>}
          {i.refs && i.refs.length > 0 && (
            <p className="mt-0.5 flex flex-wrap gap-x-3 text-xs">
              {i.refs.map((r) => (
                <Link key={r.href + r.label} href={r.href} className="underline underline-offset-2">
                  {r.label}
                </Link>
              ))}
            </p>
          )}
        </li>
      ))}
    </ul>
  );
}

function IssueList({ issues, title }: { issues: ClosingIssue[]; title: string }) {
  const shown = issues.filter((i) => i.level !== 'info');
  return (
    <Card title={title}>
      {shown.length === 0 ? (
        <p className="text-sm text-[#16A36A]">✓ Every check passed.</p>
      ) : (
        <IssueItems issues={shown} />
      )}
    </Card>
  );
}

/** The day's money: bookings, cash, GCash/bank (system-reported), expenses, withdrawals, EOD. */
function Summary({
  snap: s,
  isAdmin,
  heading,
}: {
  snap: ClosingSnapshot;
  isAdmin: boolean;
  heading: string;
}) {
  const statuses = Object.entries(s.counts.sessionsByStatus)
    .map(([k, n]) => `${n} ${k.replace('_', '-')}`)
    .join(' · ');
  const expected = s.expected?.expectedCash ?? null;
  return (
    <>
      <Card title={`Bookings & payments · ${heading}`}>
        <dl className="divide-y divide-slate-100 dark:divide-zinc-800">
          <Row label="Sales (Total paid)" value={peso(s.totals.sales)} />
          <Row
            label="Money received"
            value={peso(s.totals.received)}
            detail={`${s.counts.bookingsPaid} booking${s.counts.bookingsPaid === 1 ? '' : 's'} paid`}
          />
          <Row label="Sessions" value={String(s.counts.sessions)} detail={statuses || undefined} />
          <Row
            label="Cash In logged"
            value={peso(s.totals.cashIn)}
            detail={`${s.counts.cashIn} entr${s.counts.cashIn === 1 ? 'y' : 'ies'}`}
          />
          <Row
            label="Expenses"
            value={s.totals.expenses > 0 ? `−${peso(s.totals.expenses)}` : peso(0)}
            detail={
              s.totals.expenses > 0 ? `${peso(s.totals.cashExpenses)} from the drawer` : undefined
            }
            tone={s.totals.expenses > 0 ? 'text-red-600 dark:text-red-400' : undefined}
          />
          <Row
            label="Withdrawals"
            value={s.totals.withdrawals > 0 ? `−${peso(s.totals.withdrawals)}` : peso(0)}
          />
          {(s.totals.advancesOut > 0 || s.totals.repayments > 0) && (
            <Row
              label="Staff advances / repayments"
              value={`−${peso(s.totals.advancesOut)} / +${peso(s.totals.repayments)}`}
            />
          )}
          {isAdmin && s.totals.net !== null && (
            <Row label="Net sales" value={peso(s.totals.net)} detail="sales − expenses" strong />
          )}
        </dl>
      </Card>

      <Card title="Cash reconciliation">
        <dl className="divide-y divide-slate-100 dark:divide-zinc-800">
          <Row
            label="Manual EOD cash on hand"
            value={s.eod.reported === null ? 'Not entered' : peso(s.eod.reported)}
            detail={
              s.eod.filings[0]
                ? `by ${s.eod.filings.map((f) => f.staffName ?? '—').join(', ')}`
                : undefined
            }
          />
          {s.eod.edit && (
            <Row
              label="Corrected by an admin"
              value={
                s.eod.edit.originalAmount === null
                  ? 'filed by admin'
                  : `from ${peso(s.eod.edit.originalAmount)}`
              }
              detail={s.eod.edit.reason ?? undefined}
            />
          )}
          <Row label="Cash received on bookings" value={peso(s.totals.cash)} />
          {isAdmin && (
            <>
              <Row
                label="System expected cash"
                value={expected === null ? 'Can’t work out' : peso(expected)}
                detail={
                  s.expected?.startCash != null
                    ? `started the day with ${peso(s.expected.startCash)}`
                    : undefined
                }
              />
              <Row
                label="Cash variance"
                value={s.cashVariance === null ? '—' : signed(s.cashVariance)}
                strong
                tone={
                  s.cashVariance === null
                    ? undefined
                    : Math.abs(s.cashVariance) < 0.005
                      ? 'text-[#16A36A]'
                      : 'text-[#D94848]'
                }
                detail={s.tolerance > 0 ? `tolerance ${peso(s.tolerance)}` : 'tolerance ₱0.00'}
              />
            </>
          )}
        </dl>
        {!isAdmin && (
          <p className={`mt-1 text-xs ${MUTED}`}>
            Count blind: the expected amount is checked by the system and shown to admins only.
          </p>
        )}
      </Card>

      <Card
        title="GCash / bank"
        aside={
          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-zinc-800 dark:text-zinc-300">
            System-reported · not counted
          </span>
        }
      >
        <dl className="divide-y divide-slate-100 dark:divide-zinc-800">
          <Row label="Received by GCash / bank" value={peso(s.totals.nonCash)} strong />
          {s.totals.nonCashByMode.map((m) => (
            <Row key={m.mode} label={m.mode} value={peso(m.amount)} />
          ))}
        </dl>
        <p className={`mt-1 text-xs ${MUTED}`}>
          Totals from the booking payments. There’s no manual GCash/bank figure, so it isn’t
          reconciled.
        </p>
      </Card>
    </>
  );
}

/** Admin: approve (acknowledging the exceptions) or send back a closing that needs review. */
function ReviewForm({
  closingId,
  own,
  issues,
  onChanged,
}: {
  closingId: string;
  own: boolean;
  issues: ClosingIssue[];
  onChanged: () => void;
}) {
  const [note, setNote] = useState('');
  const [ack, setAck] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const noteId = useId();
  const exceptions = issues.filter((i) => i.level !== 'info');

  if (own) {
    return (
      <Card title="Review Daily Closing">
        <p className={`text-sm ${MUTED}`}>
          You submitted this closing, so another admin reviews it.
        </p>
      </Card>
    );
  }

  const decide = (decision: 'approve' | 'reject') => {
    setError(null);
    const fd = new FormData();
    fd.set('closingId', closingId);
    fd.set('decision', decision);
    fd.set('note', note);
    if (ack) fd.set('acknowledge', 'on');
    start(async () => {
      const r = await reviewDailyClosing(fd);
      if (!r.ok) setError(r.error);
      else onChanged();
    });
  };

  return (
    <Card title="Review Daily Closing">
      <p className={`mb-2 text-sm ${MUTED}`}>
        Approving the closing doesn’t approve any change request. Those stay in{' '}
        <Link href="/admin/finances?tab=approvals" className="underline">
          Approvals
        </Link>
        .
      </p>
      <label htmlFor={noteId} className="block">
        <span className={`mb-1 block text-xs ${MUTED}`}>
          Explanation (required): what you checked, or why it’s sent back
        </span>
        <textarea
          id={noteId}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={3}
          maxLength={1000}
          className={INPUT}
        />
      </label>
      <label className="mt-2 flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          checked={ack}
          onChange={(e) => setAck(e.target.checked)}
          className="mt-0.5"
        />
        <span className={H}>
          I reviewed every exception
          {exceptions.length > 0 && (
            <span className={`block text-xs ${MUTED}`}>
              {exceptions.map((i) => i.title).join(' · ')}
            </span>
          )}
        </span>
      </label>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => decide('approve')}
          disabled={busy || !ack || note.trim().length < 3}
          className="rounded-md bg-[#16A36A] px-4 py-2 text-sm font-semibold text-white hover:bg-[#16A36A]/90 disabled:cursor-not-allowed disabled:opacity-50"
        >
          Approve closing
        </button>
        <button
          type="button"
          onClick={() => decide('reject')}
          disabled={busy || note.trim().length < 3}
          className={BTN_SECONDARY}
        >
          Send back to staff
        </button>
      </div>
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
    </Card>
  );
}

function ToleranceSetting({ value, onChanged }: { value: number; onChanged: () => void }) {
  const [v, setV] = useState(value.toFixed(2));
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const id = useId();
  return (
    <Card title="Setting: cash variance tolerance">
      <p className={`mb-2 text-xs ${MUTED}`}>
        A cash variance up to this amount (either way) still approves automatically. ₱0.00 = any
        variance goes to an admin. It never blocks staff from submitting.
      </p>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const fd = new FormData();
          fd.set('tolerance', v);
          start(async () => {
            const r = await setClosingTolerance(fd);
            setMsg(r.ok ? 'Saved.' : r.error);
            if (r.ok) onChanged();
          });
        }}
      >
        <label htmlFor={id} className="block">
          <span className={`mb-1 block text-xs ${MUTED}`}>Tolerance (₱)</span>
          <input
            id={id}
            type="number"
            min="0"
            step="0.01"
            value={v}
            onChange={(e) => setV(e.target.value)}
            className={`${INPUT} w-32`}
          />
        </label>
        <button type="submit" disabled={busy} className={BTN_SECONDARY}>
          Save
        </button>
        {msg && <span className={`text-xs ${MUTED}`}>{msg}</span>}
      </form>
    </Card>
  );
}
