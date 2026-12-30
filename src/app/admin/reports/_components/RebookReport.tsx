import Link from 'next/link';
import type { RebookTally } from '@/lib/services/rebook-report';
import { fmtPhDate } from '@/lib/timezone';

const WAS: Record<string, string> = {
  pending: 'Pending',
  confirmed: 'Confirmed',
  no_show: 'No-show',
  cancelled: 'Cancelled',
};

const peso = (n: number) => `₱${n.toLocaleString('en-PH', { minimumFractionDigits: 2 })}`;

/** Rebooks and no-shows for the month, with each rebook listed. */
export function RebookReport({ tally }: { tally: RebookTally }) {
  const th = 'px-4 py-2 font-medium text-zinc-600 dark:text-zinc-400';
  const td = 'px-4 py-2 text-zinc-800 dark:text-zinc-200';
  return (
    <div className="rounded-lg border border-zinc-200 bg-white p-6 dark:border-zinc-800 dark:bg-zinc-900">
      <h2 className="mb-4 text-lg font-semibold text-zinc-900 dark:text-zinc-100">
        Rebooks &amp; no-shows
      </h2>
      <dl className="mb-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Stat label="Rebooks" value={String(tally.rebooks)} />
        <Stat label="Rebooked after a no-show" value={String(tally.rebooksFromNoShow)} />
        <Stat label="No-shows" value={String(tally.noShows)} />
        <Stat label="Rescheduling fees" value={peso(tally.fees)} />
      </dl>
      {tally.rows.length === 0 ? (
        <p className="text-sm text-zinc-500">No rebooks this month.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-zinc-200 bg-zinc-50 text-left dark:border-zinc-800 dark:bg-zinc-800/50">
                <th className={th}>Client</th>
                <th className={th}>Original date</th>
                <th className={th}>Was</th>
                <th className={th}>Rebooked on</th>
                <th className={th}>New date</th>
                <th className={`${th} text-right`}>Fee</th>
              </tr>
            </thead>
            <tbody>
              {tally.rows.map((r) => (
                <tr key={r.id} className="border-b border-zinc-100 dark:border-zinc-800">
                  <td className={td}>
                    <Link href={`/admin/bookings/${r.id}`} className="underline underline-offset-2">
                      {r.client}
                    </Link>
                  </td>
                  <td className={td}>{fmtPhDate.format(new Date(r.originalStartsAt))}</td>
                  <td className={td}>
                    {r.originalStatus ? (WAS[r.originalStatus] ?? r.originalStatus) : '—'}
                  </td>
                  <td className={td}>{fmtPhDate.format(new Date(r.rebookedOn))}</td>
                  <td className={td}>{fmtPhDate.format(new Date(r.newStartsAt))}</td>
                  <td className={`${td} text-right`}>{r.fee > 0 ? peso(r.fee) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md bg-zinc-50 px-3 py-2 dark:bg-zinc-800/50">
      <dt className="text-xs text-zinc-500">{label}</dt>
      <dd className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">{value}</dd>
    </div>
  );
}
