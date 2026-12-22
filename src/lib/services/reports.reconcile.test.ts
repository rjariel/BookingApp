/**
 * Reconciliation: the Reports page's monthly figures, computed by the app's
 * own code, must equal figures computed independently in SQL from the raw
 * ledger. Read-only. Skipped unless RECONCILE_DATABASE_URL is set, so the
 * normal unit run (and CI) doesn't need a database:
 *
 *   RECONCILE_DATABASE_URL=… npx vitest run src/lib/services/reports.reconcile.test.ts
 *
 * Point it at staging (a sanitized copy of production), never write tests
 * that change data here.
 */
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const url = process.env.RECONCILE_DATABASE_URL;

vi.mock('server-only', () => ({}));
vi.mock('@/auth', () => ({ auth: async () => null }));
vi.mock('@/lib/permissions', () => ({ requireModule: async () => undefined }));

/** Months with data on the staging copy (July–December 2026). */
const MONTHS: [number, number][] = [
  [2026, 7],
  [2026, 8],
  [2026, 9],
  [2026, 10],
  [2026, 11],
  [2026, 12],
];

describe.skipIf(!url)('Reports reconcile with the ledger', () => {
  let sql: postgres.Sql;
  let reports: typeof import('./reports');

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.AUTH_SECRET ??= 'reconcile-test-secret';
    process.env.SKIP_ENV_VALIDATION = '1';
    sql = postgres(url as string, { max: 1 });
    reports = await import('./reports');
  });

  afterAll(async () => {
    await sql?.end();
  });

  /** Sales: every payment on the later of its PH paid day and PH session day. */
  async function independentIncome(start: string, end: string): Promise<number> {
    const [r] = await sql`
      select coalesce(sum(p.amount), 0)::text as total
      from booking_payments p join bookings b on b.id = p.booking_id
      where greatest((p.paid_at at time zone 'Asia/Manila')::date,
                     (b.starts_at at time zone 'Asia/Manila')::date) >= ${start}::date
        and greatest((p.paid_at at time zone 'Asia/Manila')::date,
                     (b.starts_at at time zone 'Asia/Manila')::date) < ${end}::date`;
    return Number(r?.total);
  }

  async function independentExpenses(start: string, end: string): Promise<number> {
    const [r] = await sql`
      select coalesce(sum(amount), 0)::text as total from expenses
      where spent_on >= ${start}::date and spent_on < ${end}::date`;
    return Number(r?.total);
  }

  it.each(MONTHS)('%i-%i: income, expenses and net profit match the ledger', async (y, m) => {
    const start = `${y}-${String(m).padStart(2, '0')}-01`;
    const end = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
    const report = await reports.getMonthlyReport(y, m);
    const income = await independentIncome(start, end);
    const spent = await independentExpenses(start, end);

    expect(report.income).toBeCloseTo(income, 2);
    expect(report.expenses).toBeCloseTo(spent, 2);
    expect(report.netProfit).toBeCloseTo(income - spent, 2);
  });

  it.each(MONTHS)('%i-%i: daily table and trend chart add up to the month cards', async (y, m) => {
    const [report, daily, trend] = await Promise.all([
      reports.getMonthlyReport(y, m),
      reports.getDailyIncome(y, m),
      reports.getMonthlyTrend(y, m),
    ]);
    const sum = (xs: number[]) => Math.round(xs.reduce((a, b) => a + b, 0) * 100) / 100;

    expect(sum(daily.map((d) => d.gross))).toBeCloseTo(report.income, 2);
    expect(sum(daily.map((d) => d.expenses))).toBeCloseTo(report.expenses, 2);
    expect(sum(daily.map((d) => d.net))).toBeCloseTo(report.netProfit, 2);
    expect(sum(trend.map((d) => d.income))).toBeCloseTo(report.income, 2);
    expect(sum(trend.map((d) => d.expenses))).toBeCloseTo(report.expenses, 2);
  });

  it('Packages Breakdown sums to the month income', async () => {
    for (const [y, m] of MONTHS) {
      const [report, tally] = await Promise.all([
        reports.getMonthlyReport(y, m),
        reports.getPackagesTally(y, m),
      ]);
      const total = tally.reduce((a, t) => a + t.revenue, 0);
      expect(total, `${y}-${m}`).toBeCloseTo(report.income, 2);
    }
  });
});
