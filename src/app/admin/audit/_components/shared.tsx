import type { AuditDayStatus, AuditSummary } from '@/lib/audit';
import { isFullyAccounted, VARIANCE_EPSILON } from '@/lib/audit';

/** Pesos with the minus before the sign: −₱352.00, not ₱-352.00. Sub-centavo noise shows ₱0.00. */
export const fmt = (v: number) => {
  const peso = `₱${Math.abs(v).toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
  return v <= -0.005 ? `−${peso}` : peso;
};

export const fmtExpenses = (v: number) => (v > 0 ? `−${fmt(v)}` : fmt(0));

// One colour per kind of figure, used on the calendar cards and the day
// breakdown so each line reads at a glance.
// Financial category colours (design brief), with lighter dark-mode matches.
// Category (income, expense, salary…) and payment method (cash, GCash/bank) are
// separate: a salary paid by bank transfer is still amber, it just doesn't
// touch the drawer.
export const FIN = {
  income: 'text-[#16865D] dark:text-emerald-400',
  expense: 'text-[#D94848] dark:text-red-400',
  withdrawal: 'text-[#C2413B] dark:text-red-500',
  salary: 'text-[#B45309] dark:text-amber-400',
  bank: 'text-[#2563A6] dark:text-sky-400',
  balance: 'text-[#475569] dark:text-slate-300',
} as const;

/** Label for money paid by any method other than cash (GCash, BDO, BPI, …). */
export const NON_CASH_LABEL = 'GCash / Bank Transfer';

export const TONE = {
  total: 'text-amber-600 dark:text-amber-400',
  cash: FIN.income,
  nonCash: FIN.bank,
  expenses: FIN.expense,
  expected: 'text-sky-600 dark:text-sky-400',
  eod: 'text-violet-600 dark:text-violet-400',
} as const;

/** The figure's colour, or muted grey for zero so colour only marks real money. */
export function toneFor(value: number, tone: string): string {
  return value === 0 ? 'text-zinc-400 dark:text-zinc-600' : tone;
}

export function SummaryStat({
  label,
  value,
  bold,
  large,
  tone,
}: {
  label: string;
  value: string;
  bold?: boolean;
  large?: boolean;
  /** Colour class from TONE; overrides the default grey. */
  tone?: string;
}) {
  return (
    <div>
      <p className="text-xs text-zinc-500 mb-0.5">{label}</p>
      <p
        className={`${large ? 'text-xl' : 'text-sm'} ${
          bold
            ? `font-semibold ${tone ?? 'text-zinc-900 dark:text-zinc-100'}`
            : `font-medium ${tone ?? 'text-zinc-600 dark:text-zinc-400'}`
        }`}
      >
        {value}
      </p>
    </div>
  );
}

// Marks a figure as computed automatically from booking data, as opposed to
// manually entered/self-reported by staff.
export function AutoIcon({ className = '' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      className={`inline-block h-3 w-3 text-amber-500 dark:text-amber-400 ${className}`}
      aria-hidden="true"
    >
      <title>Automated</title>
      <path d="M13 2 4 14h6l-1 8 9-12h-6l1-8z" />
    </svg>
  );
}

// "Misaligned money" flag: the EOD drawer count staff reported vs. the cash
// the records say the drawer should hold. Staff get no amount (variance null,
// blind count): only whether any day in the period was off.
export function issueFlag(variance: number | null, flagged = false) {
  if (variance === null) {
    return flagged ? (
      <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-600 dark:bg-red-950/30 dark:text-red-400">
        ⚠ Admin review
      </span>
    ) : (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-600 dark:bg-emerald-950/30 dark:text-emerald-400">
        ✓ OK
      </span>
    );
  }
  if (Math.abs(variance) < VARIANCE_EPSILON) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-600 dark:bg-emerald-950/30 dark:text-emerald-400">
        ✓ OK
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-600 dark:bg-red-950/30 dark:text-red-400">
      ⚠ {variance > 0 ? '+' : '−'}
      {fmt(Math.abs(variance))}
    </span>
  );
}

// Short explanation for why a flag likely appeared. Expected cash only knows
// cash booking payments, so extra cash is usually a sale made outside a
// booking (walk-in prints, frames) or a booking that wasn't entered. A flag
// isn't proof of a shortfall; it's a prompt to check what the cash was for.
export function flagNote(variance: number): string {
  if (variance > 0) {
    return 'More cash than expected. Likely a cash sale outside a booking (walk-in prints, frames, etc.) or a booking that wasn’t entered in the app — not necessarily a problem.';
  }
  return 'Less cash than expected. Worth checking: a miscount, a cash expense or withdrawal that wasn’t recorded, or a payment entered as Cash that was actually GCash.';
}

/** "✓ All accounted" or what still needs attention in a period. */
export function AccountedBadge({ summary }: { summary: AuditSummary }) {
  const { flagged, missing } = summary.counts;
  if (isFullyAccounted(summary)) {
    return (
      <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-600 dark:bg-emerald-950/30 dark:text-emerald-400">
        ✓ All accounted
      </span>
    );
  }
  return (
    <span className="inline-flex flex-wrap gap-1">
      {flagged > 0 && (
        <span className="whitespace-nowrap rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-600 dark:bg-red-950/30 dark:text-red-400">
          {flagged} flagged
        </span>
      )}
      {missing > 0 && (
        <span className="whitespace-nowrap rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700 dark:bg-amber-950/30 dark:text-amber-400">
          {missing} missing EOD
        </span>
      )}
    </span>
  );
}

/** The period's latest EOD count with its date, e.g. "₱1,071.00 · Dec 3". */
export function fmtLastEod(summary: AuditSummary): string {
  const last = summary.lastReported;
  if (!last) return '—';
  const day = new Date(`${last.date}T00:00:00Z`).toLocaleDateString('en-PH', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
  return `${fmt(last.amount)} · ${day}`;
}

/** Totals strip for a period (month or week): net sales first (admins only), then the parts. */
export function PeriodSummary({
  title,
  summary,
  showNet,
}: {
  title: string;
  summary: AuditSummary;
  /** Net sales is admin-only. */
  showNet: boolean;
}) {
  return (
    <div className="rounded-lg border border-zinc-200 bg-zinc-50 px-5 py-4 dark:border-zinc-800 dark:bg-zinc-900/50">
      <p className="mb-3 text-xs font-medium uppercase tracking-wide text-zinc-500">{title}</p>
      <div className="flex flex-wrap items-end gap-x-8 gap-y-4">
        {showNet && <SummaryStat label="Net sales" value={fmt(summary.net)} bold large />}
        <SummaryStat label="Income" value={fmt(summary.income)} bold={!showNet} large={!showNet} />
        <SummaryStat
          label="Expenses"
          value={fmtExpenses(summary.expenses)}
          tone={summary.expenses ? FIN.expense : undefined}
        />
        <SummaryStat label="Last EOD" value={fmtLastEod(summary)} />
        <div>
          <p className="text-xs text-zinc-500 mb-0.5">EOD vs expected</p>
          {issueFlag(summary.variance, summary.counts.flagged > 0)}
        </div>
        <div>
          <p className="text-xs text-zinc-500 mb-0.5">Accounted</p>
          <AccountedBadge summary={summary} />
        </div>
      </div>
    </div>
  );
}

/** Shared table header/cell classes for the weekly and monthly tables. */
export const th =
  'px-3 py-2 text-right text-xs font-medium uppercase tracking-wide text-zinc-500 first:text-left';
/** Table cell layout without a text colour, for cells that set their own (e.g. red expenses). */
export const tdBase = 'px-3 py-2.5 text-right first:text-left';
export const td = `${tdBase} text-zinc-700 dark:text-zinc-300`;
/** Expense cell: red when there is an amount, else the normal cell. */
export const tdExpense = (amount: number) => (amount ? `${tdBase} ${FIN.expense}` : td);

// ── Audit palette (light per the design brief, matched dark) ─────────────
export const UI = {
  page: 'bg-[#F5F7FA] dark:bg-zinc-950',
  card: 'rounded-lg border border-slate-200 bg-white dark:border-zinc-800 dark:bg-zinc-900',
  heading: 'text-[#172B4D] dark:text-zinc-100',
  muted: 'text-[#64748B] dark:text-zinc-400',
  primaryButton:
    'rounded-md bg-[#172B4D] px-3 py-1.5 text-sm font-medium text-white hover:bg-[#172B4D]/90 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300',
  secondaryButton:
    'rounded-md border border-slate-300 px-3 py-1.5 text-sm font-medium text-[#172B4D] hover:bg-slate-50 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800',
} as const;

type StatusTone = 'green' | 'amber' | 'red' | 'grey';

const TONE_CLASSES: Record<
  StatusTone,
  { dot: string; text: string; soft: string; border: string }
> = {
  green: {
    dot: 'bg-[#16A36A]',
    text: 'text-[#16A36A]',
    soft: 'bg-[#16A36A]/10',
    border: 'border-[#16A36A]/40',
  },
  amber: {
    dot: 'bg-[#E5A000]',
    text: 'text-[#B87F00] dark:text-[#E5A000]',
    soft: 'bg-[#E5A000]/10',
    border: 'border-[#E5A000]/50',
  },
  red: {
    dot: 'bg-[#D94848]',
    text: 'text-[#D94848]',
    soft: 'bg-[#D94848]/10',
    border: 'border-[#D94848]/50',
  },
  grey: {
    dot: 'bg-slate-300 dark:bg-zinc-600',
    text: 'text-[#64748B] dark:text-zinc-400',
    soft: 'bg-slate-100 dark:bg-zinc-800',
    border: 'border-slate-200 dark:border-zinc-800',
  },
};

/** What each day status means on screen: one label and one colour per status. */
export const STATUS_META: Record<AuditDayStatus, { label: string; tone: StatusTone }> = {
  ok: { label: 'Balanced', tone: 'green' },
  flagged: { label: 'Needs review', tone: 'red' },
  missing: { label: 'Missing EOD', tone: 'amber' },
  pending: { label: 'Pending', tone: 'amber' },
  unverified: { label: 'Can’t check yet', tone: 'grey' },
  idle: { label: 'No activity', tone: 'grey' },
  upcoming: { label: 'Upcoming', tone: 'grey' },
};

export function statusClasses(status: AuditDayStatus) {
  return TONE_CLASSES[STATUS_META[status].tone];
}

/** Variance tone: green when it balances, red when it doesn't. */
export function varianceClasses(variance: number) {
  return TONE_CLASSES[Math.abs(variance) < VARIANCE_EPSILON ? 'green' : 'red'];
}

export function fmtSigned(v: number): string {
  if (Math.abs(v) < VARIANCE_EPSILON) return fmt(0);
  return `${v > 0 ? '+' : '−'}${fmt(Math.abs(v))}`;
}

export function StatusPill({ status }: { status: AuditDayStatus }) {
  const c = statusClasses(status);
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${c.soft} ${c.text}`}
    >
      <span className={`size-1.5 rounded-full ${c.dot}`} aria-hidden="true" />
      {STATUS_META[status].label}
    </span>
  );
}
