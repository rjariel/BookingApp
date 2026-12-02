import type { AuditSummary } from '@/lib/audit';
import { isFullyAccounted, VARIANCE_EPSILON } from '@/lib/audit';

export const fmt = (v: number) => `₱${v.toLocaleString('en-PH', { minimumFractionDigits: 2 })}`;

export const fmtExpenses = (v: number) => (v > 0 ? `−${fmt(v)}` : fmt(0));

export function SummaryStat({
  label,
  value,
  bold,
  large,
}: {
  label: string;
  value: string;
  bold?: boolean;
  large?: boolean;
}) {
  return (
    <div>
      <p className="text-xs text-zinc-500 mb-0.5">{label}</p>
      <p
        className={`${large ? 'text-xl' : 'text-sm'} ${
          bold
            ? 'font-semibold text-zinc-900 dark:text-zinc-100'
            : 'text-zinc-600 dark:text-zinc-400'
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

// "Misaligned money" flag: what staff reported (EOD) vs. what the system
// computed from bookings.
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

// Short explanation for why a flag likely appeared. Reported EOD usually
// runs *higher* than Income because Income only counts booking revenue
// (packages + add-ons) — it has no visibility into walk-in print sales,
// frame sales, or anything else sold outside a formal booking, which staff
// still correctly count as cash on hand. A flag isn't proof of a shortfall;
// it's a prompt to check what the extra (or missing) cash was for.
export function flagNote(variance: number): string {
  if (variance > 0) {
    return 'Reported EOD is higher than Income. Likely a non-booking sale (walk-in prints, frames, etc.) that Income doesn’t track — not necessarily a shortfall.';
  }
  return 'Reported EOD is lower than Income. Worth checking: a missed/incomplete cash count, or a booking payment that wasn’t actually collected yet.';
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

/** Totals strip for a period (month or week): net sales first, then the parts. */
export function PeriodSummary({ title, summary }: { title: string; summary: AuditSummary }) {
  return (
    <div className="rounded-lg border border-zinc-200 bg-zinc-50 px-5 py-4 dark:border-zinc-800 dark:bg-zinc-900/50">
      <p className="mb-3 text-xs font-medium uppercase tracking-wide text-zinc-500">{title}</p>
      <div className="flex flex-wrap items-end gap-x-8 gap-y-4">
        <SummaryStat label="Net sales" value={fmt(summary.net)} bold large />
        <SummaryStat label="Income" value={fmt(summary.income)} />
        <SummaryStat label="Expenses" value={fmtExpenses(summary.expenses)} />
        <SummaryStat label="Reported EOD" value={fmt(summary.reported)} />
        <div>
          <p className="text-xs text-zinc-500 mb-0.5">EOD vs income</p>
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
