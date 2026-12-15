'use client';

import { format, parseISO } from 'date-fns';
import Link from 'next/link';
import type { ReactNode } from 'react';
import type { AuditDay } from '@/lib/services/reports';
import { FIN, fmt, UI } from './shared';

/** Expense types paid to staff (salary, wages…): amber, not red. */
const STAFF_PAY = /salar|wage|payroll|staff|allowance/i;

interface Tx {
  key: string;
  title: ReactNode;
  category: string;
  method: string;
  /** Signed: money in is positive, money out negative. */
  amount: number;
  tone: string;
}

/**
 * The day's money movements in one list: booking payments (one row per method),
 * expenses, and the drawer's withdrawals and staff advances. Built only from the
 * audit day's data; nothing is recalculated. Withdrawals and advances are only
 * known as day totals, so each shows as one row.
 */
export function DayTransactions({ day: d }: { day: AuditDay }) {
  const rows: Tx[] = [];

  for (const b of d.bookingPayments) {
    if (b.sessionOnly) continue; // nothing collected today; it shows under Booking details
    const advance = b.sessionDate > d.date;
    const parts =
      b.byMode.length > 0 ? b.byMode : [{ mode: b.modes[0] ?? 'Cash', amount: b.amount }];
    for (const m of parts) {
      if (Math.abs(m.amount) < 0.005) continue;
      const cash = m.mode === 'Cash';
      rows.push({
        key: `b-${b.bookingId}-${m.mode}`,
        title: (
          <Link
            href={`/admin/bookings/${b.bookingId}`}
            className="underline decoration-slate-300 underline-offset-2 hover:decoration-current dark:decoration-zinc-600"
          >
            {b.client}
          </Link>
        ),
        category: advance
          ? `Booking advance · for ${format(parseISO(b.sessionDate), 'MMM d')}`
          : 'Booking income',
        method: m.mode,
        amount: m.amount,
        tone: cash ? FIN.income : FIN.bank,
      });
    }
  }

  d.expenseItems.forEach((e, i) => {
    rows.push({
      key: `e-${i}`,
      title: e.description || e.type,
      category: e.type,
      method: e.fromDrawer ? (e.mode ?? 'Cash') : (e.mode ?? 'Not cash'),
      amount: -e.amount,
      tone: STAFF_PAY.test(e.type) ? FIN.salary : FIN.expense,
    });
  });

  if (d.withdrawals > 0) {
    rows.push({
      key: 'withdrawals',
      title: 'Cash withdrawals',
      category: 'Withdrawal',
      method: 'Cash',
      amount: -d.withdrawals,
      tone: FIN.withdrawal,
    });
  }
  if (d.advancesOut > 0) {
    rows.push({
      key: 'advances',
      title: 'Staff cash advances',
      category: 'Staff advance',
      method: 'Cash',
      amount: -d.advancesOut,
      tone: FIN.salary,
    });
  }
  if (d.repayments > 0) {
    rows.push({
      key: 'repayments',
      title: 'Staff advance repayments',
      category: 'Repayment',
      method: 'Cash',
      amount: d.repayments,
      tone: FIN.income,
    });
  }

  if (rows.length === 0) {
    return <p className={`text-sm ${UI.muted}`}>No money moved this day.</p>;
  }

  return (
    <ul className="divide-y divide-slate-100 text-sm dark:divide-zinc-800">
      {rows.map((t) => (
        <li key={t.key} className="flex items-start justify-between gap-4 py-2">
          <div className="min-w-0">
            <p className={`truncate ${UI.heading}`}>{t.title}</p>
            <p className="truncate text-xs">
              <span className={`font-medium ${t.tone}`}>{t.category}</span>
              <span className={UI.muted}> · </span>
              <span className={t.method === 'Cash' ? UI.muted : FIN.bank}>{t.method}</span>
            </p>
          </div>
          <span className={`shrink-0 font-medium tabular-nums ${t.tone}`}>
            {t.amount < 0 ? '−' : '+'}
            {fmt(Math.abs(t.amount))}
          </span>
        </li>
      ))}
    </ul>
  );
}
