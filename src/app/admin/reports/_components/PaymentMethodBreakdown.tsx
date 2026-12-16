import type { ModeSummary } from '@/lib/payment-mode-summary';

const peso = (n: number) =>
  `${n < 0 ? '−' : ''}₱${Math.abs(n).toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const th = 'px-4 py-2 font-medium text-zinc-600 dark:text-zinc-400';
const td = 'px-4 py-2 text-zinc-800 dark:text-zinc-200';

/** Month totals per payment method (Cash, GCash, BDO, BPI, …). */
export function PaymentMethodBreakdown({ summary }: { summary: ModeSummary }) {
  return (
    <section className="rounded-lg border border-zinc-200 bg-white p-6 dark:border-zinc-800 dark:bg-zinc-900">
      <h2 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">Payment methods</h2>
      <p className="mt-1 text-sm text-zinc-500">
        Booking payments collected this month, by method. Counted on the day the money came in.
      </p>

      {summary.rows.length === 0 ? (
        <p className="mt-4 text-sm text-zinc-400">No payments this month.</p>
      ) : (
        <>
          <dl className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Stat label="Cash" value={peso(summary.cash)} />
            <Stat label="GCash & banks" value={peso(summary.nonCash)} />
            <Stat label="Total collected" value={peso(summary.total)} strong />
          </dl>

          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-zinc-200 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-800/50">
                  <th className={`${th} text-left`}>Method</th>
                  <th className={`${th} text-right`}>Payments</th>
                  <th className={`${th} text-right`}>Amount</th>
                  <th className={`${th} w-2/5 text-left`}>Share</th>
                </tr>
              </thead>
              <tbody>
                {summary.rows.map((r) => (
                  <tr key={r.mode} className="border-b border-zinc-100 dark:border-zinc-800">
                    <td className={`${td} font-medium`}>{r.mode}</td>
                    <td className={`${td} text-right tabular-nums`}>{r.count}</td>
                    <td className={`${td} whitespace-nowrap text-right tabular-nums`}>
                      {peso(r.amount)}
                    </td>
                    <td className={td}>
                      <div className="flex items-center gap-2">
                        <div className="h-2 flex-1 rounded-full bg-zinc-100 dark:bg-zinc-800">
                          <div
                            className="h-2 rounded-full bg-zinc-700 dark:bg-zinc-300"
                            style={{ width: `${Math.max(0, Math.min(100, r.share))}%` }}
                          />
                        </div>
                        <span className="w-12 text-right text-xs tabular-nums text-zinc-500">
                          {r.share.toFixed(1)}%
                        </span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="font-semibold">
                  <td className={td}>Total</td>
                  <td className={`${td} text-right tabular-nums`}>{summary.count}</td>
                  <td className={`${td} whitespace-nowrap text-right tabular-nums`}>
                    {peso(summary.total)}
                  </td>
                  <td className={td} />
                </tr>
              </tfoot>
            </table>
          </div>
          <p className="mt-2 text-xs text-zinc-500">
            Payments with no method recorded count as Cash. Corrections are taken off the method
            they were made in.
          </p>
        </>
      )}
    </section>
  );
}

function Stat({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="rounded-md border border-zinc-200 px-4 py-3 dark:border-zinc-800">
      <dt className="text-xs text-zinc-500">{label}</dt>
      <dd
        className={`mt-0.5 text-xl tabular-nums text-zinc-900 dark:text-zinc-100 ${strong ? 'font-semibold' : 'font-medium'}`}
      >
        {value}
      </dd>
    </div>
  );
}
