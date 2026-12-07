import type { AuditSummary } from '@/lib/audit';
import { isFullyAccounted, VARIANCE_EPSILON } from '@/lib/audit';

export const fmt = (v: number) => `₱${v.toLocaleString('en-PH', { minimumFractionDigits: 2 })}`;

export const fmtExpenses = (v: number) => (v > 0 ? `−${fmt(v)}` : fmt(0));

// One colour per kind of figure, used on the calendar cards and the day
// breakdown so each line reads at a glance.
export const TONE = {
  total: 'text-amber-600 dark:text-amber-400',
  cash: 'text-emerald-600 dark:text-emerald-400',
  nonCash: 'text-indigo-600 dark:text-indigo-400',
  expenses: 'text-rose-600 dark:text-rose-400',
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
// the records say the drawer should hold.
export function issueFlag(variance: number) {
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
        <SummaryStat label="Expenses" value={fmtExpenses(summary.expenses)} />
        <SummaryStat label="Last EOD" value={fmtLastEod(summary)} />
        <div>
          <p className="text-xs text-zinc-500 mb-0.5">EOD vs expected</p>
          {issueFlag(summary.variance)}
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
export const td = 'px-3 py-2.5 text-right text-zinc-700 dark:text-zinc-300 first:text-left';
