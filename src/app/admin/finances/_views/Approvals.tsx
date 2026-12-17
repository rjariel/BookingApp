import { and, count, desc, eq, gte, ne } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import Link from 'next/link';
import { db } from '@/db';
import { cashEditRequests, users } from '@/db/schema';
import { loadEntry } from '@/lib/cash-edit-entries';
import {
  CASH_EDIT_FIELD_LABELS,
  CASH_EDIT_FIELDS,
  CASH_EDIT_KIND_LABELS,
  type CashEditKind,
  type CashEditValues,
  diffCashEdit,
  type EditOptions,
  isStaleRequest,
  showEditValue,
} from '@/lib/cash-edits';
import { methodPayments } from '@/lib/payment-methods';
import { PH_TIMEZONE } from '@/lib/timezone';
import ReviewEditButtons from '../../cashflow/_components/ReviewEditButtons';

const when = (d: Date) =>
  d.toLocaleString('en-PH', { timeZone: PH_TIMEZONE, dateStyle: 'medium', timeStyle: 'short' });

const STATUS_PILL: Record<string, string> = {
  pending: 'bg-amber-50 text-amber-700 dark:bg-amber-950/30 dark:text-amber-400',
  approved: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-400',
  rejected: 'bg-red-50 text-red-600 dark:bg-red-950/30 dark:text-red-400',
  superseded: 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400',
  withdrawn: 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400',
};

/** A request its own author rejected was withdrawn, not turned down. */
const decision = (r: { status: string; requestedBy: string; reviewedBy: string | null }) =>
  r.status === 'rejected' && r.reviewedBy === r.requestedBy ? 'withdrawn' : r.status;
const STATUS_TEXT: Record<string, string> = {
  pending: 'Pending approval',
  approved: 'Approved',
  rejected: 'Rejected',
  superseded: 'Replaced',
  withdrawn: 'Withdrawn',
};

/** Where to see the whole entry: an expense has its own page; the rest are in Transactions. */
function entryHref(kind: CashEditKind, id: string, date: string | null) {
  if (kind === 'expense') return `/admin/expenses/${id}`;
  if (kind === 'booking_payment') return `/admin/bookings/${id}`;
  const type = kind === 'cash_report' ? 'eod' : kind === 'cash_income' ? 'cash_in' : 'withdrawal';
  const d = date ?? '';
  return `/admin/finances?tab=transactions&type=${type}&from=${d}&to=${d}`;
}

function ChangeTable({
  kind,
  before,
  after,
  options,
}: {
  kind: CashEditKind;
  before: CashEditValues;
  after: CashEditValues;
  options: EditOptions;
}) {
  const to = methodPayments(after);
  const changes =
    methodPayments(before)?.map((p, i) => ({
      key: p.id,
      label: `${p.bucket === 'package' ? 'Package' : 'Add-ons'} ${showEditValue('amount', String(p.amount))} · ${p.date}`,
      from: showEditValue('paymentModeId', p.modeId, options),
      to: showEditValue('paymentModeId', to?.[i]?.modeId ?? null, options),
    })) ??
    diffCashEdit(kind, before, after).map((c) => ({
      key: c.field,
      label: CASH_EDIT_FIELD_LABELS[c.field] ?? c.field,
      from: showEditValue(c.field, c.from, options),
      to: showEditValue(c.field, c.to, options),
    }));
  return (
    <table className="text-xs">
      <thead>
        <tr className="text-left text-zinc-500">
          <th className="pb-1 pr-3 font-medium">Field</th>
          <th className="pb-1 pr-3 font-medium">Original</th>
          <th className="pb-1 font-medium">Proposed</th>
        </tr>
      </thead>
      <tbody>
        {changes.map((c) => (
          <tr key={c.key} className="align-top">
            <td className="py-0.5 pr-3 text-zinc-500">{c.label}</td>
            <td className="py-0.5 pr-3 text-zinc-600 line-through decoration-zinc-400 dark:text-zinc-400">
              {c.from}
            </td>
            <td className="py-0.5 font-semibold text-zinc-900 dark:text-zinc-100">{c.to}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Every editable field of the entry as it's saved now. */
function SavedEntry({
  kind,
  values,
  options,
}: {
  kind: CashEditKind;
  values: CashEditValues;
  options: EditOptions;
}) {
  const fields =
    kind === 'cash_report' || kind === 'booking_payment'
      ? ['date', ...CASH_EDIT_FIELDS[kind]]
      : CASH_EDIT_FIELDS[kind];
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
      {fields.map((f) => (
        <div key={f} className="contents">
          <dt className="text-zinc-500">{CASH_EDIT_FIELD_LABELS[f] ?? f}</dt>
          <dd className="text-zinc-800 dark:text-zinc-200">
            {showEditValue(f, values[f] ?? null, options)}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * Finance → Approvals. Admins: every change waiting for a decision (approve
 * or reject; their own can only be withdrawn, another admin approves it),
 * then recent decisions. Staff: their own
 * requests and what was decided.
 */
export default async function Approvals({
  viewerId,
  isAdmin,
  options,
}: {
  viewerId: string;
  isAdmin: boolean;
  options: EditOptions;
}) {
  const requester = alias(users, 'requester');
  const reviewer = alias(users, 'reviewer');
  const mine = isAdmin ? undefined : eq(cashEditRequests.requestedBy, viewerId);
  const select = {
    id: cashEditRequests.id,
    entityType: cashEditRequests.entityType,
    entityId: cashEditRequests.entityId,
    reason: cashEditRequests.reason,
    oldValues: cashEditRequests.oldValues,
    newValues: cashEditRequests.newValues,
    status: cashEditRequests.status,
    requestedBy: cashEditRequests.requestedBy,
    reviewedBy: cashEditRequests.reviewedBy,
    reviewNote: cashEditRequests.reviewNote,
    createdAt: cashEditRequests.createdAt,
    reviewedAt: cashEditRequests.reviewedAt,
    requesterName: requester.name,
    reviewerName: reviewer.name,
  };

  const [pending, decided] = await Promise.all([
    db
      .select(select)
      .from(cashEditRequests)
      .innerJoin(requester, eq(cashEditRequests.requestedBy, requester.id))
      .leftJoin(reviewer, eq(cashEditRequests.reviewedBy, reviewer.id))
      .where(and(eq(cashEditRequests.status, 'pending'), mine))
      .orderBy(cashEditRequests.createdAt),
    db
      .select(select)
      .from(cashEditRequests)
      .innerJoin(requester, eq(cashEditRequests.requestedBy, requester.id))
      .leftJoin(reviewer, eq(cashEditRequests.reviewedBy, reviewer.id))
      .where(
        and(
          ne(cashEditRequests.status, 'pending'),
          gte(cashEditRequests.createdAt, new Date(Date.now() - 90 * 86_400_000)),
          mine,
        ),
      )
      .orderBy(desc(cashEditRequests.createdAt))
      .limit(50),
  ]);

  // The entry as saved right now, to show it whole and to flag a stale request.
  // Pending requests are few (one per entry at most), so one read each is fine.
  const current = new Map(
    await Promise.all(
      pending.map(async (r) => [r.id, await loadEntry(db, r.entityType, r.entityId)] as const),
    ),
  );

  return (
    <div className="space-y-10">
      <section>
        <h2 className="mb-1 text-sm font-semibold text-zinc-800 dark:text-zinc-200">
          Waiting for approval ({pending.length})
        </h2>
        <p className="mb-3 text-xs text-zinc-500">
          {isAdmin
            ? 'Approve or reject. Saved values stay in every total until approved. Nobody approves their own request.'
            : 'Your requested changes. The saved values stay until an admin approves.'}
        </p>
        {pending.length === 0 ? (
          <p className="text-sm text-zinc-400">Nothing is waiting.</p>
        ) : (
          <ul className="space-y-3">
            {pending.map((r) => {
              const entry = current.get(r.id) ?? null;
              const stale = entry ? isStaleRequest(r.entityType, entry.values, r.oldValues) : false;
              const own = r.requestedBy === viewerId;
              return (
                <li
                  key={r.id}
                  className="rounded-lg border border-amber-200 bg-amber-50/50 p-4 dark:border-amber-900/60 dark:bg-amber-950/10"
                >
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0 space-y-3">
                      <p className="text-sm">
                        <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                          {CASH_EDIT_KIND_LABELS[r.entityType]}
                          {entry?.label ? ` · ${entry.label}` : ''}
                        </span>{' '}
                        <span className="text-zinc-500">
                          · {r.oldValues.date ?? '—'} ·{' '}
                          <Link
                            href={entryHref(r.entityType, r.entityId, r.oldValues.date ?? null)}
                            className="font-mono text-xs underline decoration-zinc-300 hover:text-zinc-800 dark:hover:text-zinc-200"
                          >
                            {r.entityId.slice(0, 8)}
                          </Link>
                        </span>
                      </p>
                      <p className="text-xs text-zinc-500">
                        Requested by{' '}
                        <span className="text-zinc-800 dark:text-zinc-200">
                          {own ? 'you' : r.requesterName}
                        </span>{' '}
                        · {when(r.createdAt)}
                      </p>
                      <ChangeTable
                        kind={r.entityType}
                        before={r.oldValues}
                        after={r.newValues}
                        options={options}
                      />
                      <p className="text-xs">
                        <span className="text-zinc-500">Reason: </span>
                        <span className="text-zinc-800 dark:text-zinc-200">{r.reason}</span>
                      </p>
                      {stale && (
                        <p
                          role="alert"
                          className="rounded-md border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300"
                        >
                          Needs review: this entry changed after the request was made, so it can't
                          be approved as is. Reject it and ask for a new request.
                        </p>
                      )}
                      {!entry && (
                        <p className="text-xs text-red-600">This entry no longer exists.</p>
                      )}
                      {entry && isAdmin && (
                        <details className="text-xs">
                          <summary className="cursor-pointer text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200">
                            Saved now
                          </summary>
                          <div className="mt-1.5">
                            <SavedEntry
                              kind={r.entityType}
                              values={entry.values}
                              options={options}
                            />
                          </div>
                        </details>
                      )}
                    </div>
                    {isAdmin ? (
                      <ReviewEditButtons requestId={r.id} stale={stale} own={own} />
                    ) : (
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_PILL.pending}`}
                      >
                        {STATUS_TEXT.pending}
                      </span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section>
        <h2 className="mb-1 text-sm font-semibold text-zinc-800 dark:text-zinc-200">
          Decided (last 90 days)
        </h2>
        <p className="mb-3 text-xs text-zinc-500">
          The activity log keeps every request and decision with the original and approved values.
        </p>
        {decided.length === 0 ? (
          <p className="text-sm text-zinc-400">No decisions yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-zinc-200 text-left text-xs text-zinc-500 dark:border-zinc-800">
                  <th className="pb-2 pr-3 font-medium">Entry</th>
                  <th className="pb-2 pr-3 font-medium">Change</th>
                  <th className="pb-2 pr-3 font-medium">Reason</th>
                  <th className="pb-2 pr-3 font-medium">Requested</th>
                  <th className="pb-2 font-medium">Decision</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {decided.map((r) => (
                  <tr key={r.id} className="align-top">
                    <td className="whitespace-nowrap py-2.5 pr-3 text-zinc-800 dark:text-zinc-200">
                      {CASH_EDIT_KIND_LABELS[r.entityType]}
                      <span className="block text-xs text-zinc-500">{r.oldValues.date}</span>
                    </td>
                    <td className="py-2.5 pr-3">
                      <ChangeTable
                        kind={r.entityType}
                        before={r.oldValues}
                        after={r.newValues}
                        options={options}
                      />
                    </td>
                    <td className="max-w-[220px] py-2.5 pr-3 text-xs text-zinc-600 dark:text-zinc-400">
                      {r.reason}
                    </td>
                    <td className="whitespace-nowrap py-2.5 pr-3 text-xs text-zinc-500">
                      {r.requesterName}
                      <span className="block">{when(r.createdAt)}</span>
                    </td>
                    <td className="py-2.5 text-xs">
                      <span
                        className={`rounded-full px-2 py-0.5 font-medium ${STATUS_PILL[decision(r)] ?? ''}`}
                      >
                        {STATUS_TEXT[decision(r)] ?? r.status}
                      </span>
                      {r.status !== 'superseded' && r.reviewedAt && (
                        <span className="mt-1 block text-zinc-500">
                          {r.reviewerName ?? '—'} · {when(r.reviewedAt)}
                        </span>
                      )}
                      {r.reviewNote && (
                        <span className="mt-0.5 block text-zinc-600 dark:text-zinc-400">
                          “{r.reviewNote}”
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

/** Pending count for the Approvals tab label (admins: everything waiting). */
export async function countPending(viewerId: string, isAdmin: boolean): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(cashEditRequests)
    .where(
      and(
        eq(cashEditRequests.status, 'pending'),
        isAdmin ? undefined : eq(cashEditRequests.requestedBy, viewerId),
      ),
    );
  return row?.n ?? 0;
}
