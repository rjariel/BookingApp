/**
 * Read-only finance integrity check. Runs every query inside a READ ONLY
 * transaction, so it can't change anything, on staging or production.
 *
 *   npx tsx --env-file=.env.staging scripts/finance-integrity.mts
 *
 * FAIL = the stored money figures contradict each other (exit code 1).
 * WARN = worth a look, may be legitimate (exit code 0).
 * Prints ids and amounts only: no client names, phones or notes.
 */

import postgres from 'postgres';

const url = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is required');

type Level = 'FAIL' | 'WARN';
type Check = {
  level: Level;
  name: string;
  rule: string;
  query: (t: postgres.TransactionSql) => Promise<postgres.Row[]>;
};

const checks: Check[] = [
  {
    level: 'FAIL',
    name: 'Running totals = payment ledger',
    rule: 'bookings.amount_paid = Σ booking_payments; addons_amount_paid = Σ addons bucket',
    query: (t) => t`
      with p as (select booking_id, sum(amount) total, coalesce(sum(amount) filter (where bucket = 'addons'), 0) addons
                 from booking_payments group by booking_id)
      select left(b.id::text, 8) id, b.amount_paid, coalesce(p.total, 0) ledger, b.addons_amount_paid, coalesce(p.addons, 0) ledger_addons
      from bookings b left join p on p.booking_id = b.id
      where b.amount_paid <> coalesce(p.total, 0) or b.addons_amount_paid <> coalesce(p.addons, 0)`,
  },
  {
    level: 'FAIL',
    name: 'Payment status matches amounts',
    rule: 'unpaid when paid ≤ 0, paid when paid ≥ total, else partial',
    query: (t) => t`
      select left(id::text, 8) id, amount_total, amount_paid, payment_status from bookings
      where payment_status::text <> case when amount_paid <= 0 then 'unpaid'
                                         when amount_paid >= amount_total then 'paid' else 'partial' end`,
  },
  {
    level: 'FAIL',
    name: 'No negative running totals',
    rule: 'amount_total, amount_paid and addons_amount_paid ≥ 0; package bucket ≥ 0',
    query: (t) => t`
      select left(id::text, 8) id, amount_total, amount_paid, addons_amount_paid from bookings
      where amount_total < 0 or amount_paid < 0 or addons_amount_paid < 0 or amount_paid - addons_amount_paid < 0`,
  },
  {
    level: 'FAIL',
    name: 'Booking total covers its add-ons',
    rule: 'amount_total ≥ Σ(add-on qty × unit price)',
    query: (t) => t`
      select left(b.id::text, 8) id, b.amount_total, sum(a.qty * a.unit_price) addons
      from bookings b join booking_addons a on a.booking_id = b.id
      group by b.id having sum(a.qty * a.unit_price) > b.amount_total`,
  },
  {
    level: 'FAIL',
    name: 'Expenses are positive',
    rule: 'expenses.amount > 0',
    query: (t) =>
      t`select left(id::text, 8) id, amount, spent_on::text from expenses where amount <= 0`,
  },
  {
    level: 'WARN',
    name: 'Amounts with odd centavos',
    rule: 'prices are whole pesos; ₱149.02 or ₱498.99 is usually a typo',
    query: (t) => t`
      select 'payment' kind, left(id::text, 8) id, amount::text, left(booking_id::text, 8) booking from booking_payments where amount <> trunc(amount)
      union all select 'booking total', left(id::text, 8), amount_total::text, '' from bookings where amount_total <> trunc(amount_total)
      union all select 'add-on price', left(id::text, 8), unit_price::text, left(booking_id::text, 8) from booking_addons where unit_price <> trunc(unit_price)
      union all select 'expense', left(id::text, 8), amount::text, '' from expenses where amount <> trunc(amount)`,
  },
  {
    level: 'WARN',
    name: 'Percentage add-on priced off another package price',
    rule: 'unit price = % × the booking’s current package price (e.g. after a package change)',
    query: (t) => t`
      select left(b.id::text, 8) id, ad.price_percent, pk.price package_price, a.unit_price,
             round(pk.price * ad.price_percent / 100, 2) expected
      from booking_addons a join addons ad on ad.id = a.addon_id
      join bookings b on b.id = a.booking_id join packages pk on pk.id = b.package_id
      where ad.price_percent is not null and a.unit_price <> round(pk.price * ad.price_percent / 100, 2)`,
  },
  {
    level: 'WARN',
    name: 'Overpaid bookings without an overpayment note',
    rule: 'paid > total should carry “Overpaid ₱…” (required at creation since Dec 2026)',
    query: (t) => t`
      select left(id::text, 8) id, status, amount_total, amount_paid, amount_paid - amount_total extra,
             to_char(created_at at time zone 'Asia/Manila', 'YYYY-MM-DD') created
      from bookings where amount_paid > amount_total and coalesce(notes, '') not ilike '%overpaid ₱%'
      order by created_at desc`,
  },
  {
    level: 'WARN',
    name: 'Expenses entered in a different month than spent',
    rule: 'informational: backdated entries (Reports used to file these under the entry month)',
    query: (t) => t`
      select to_char(spent_on, 'YYYY-MM') spent, to_char(created_at at time zone 'Asia/Manila', 'YYYY-MM') entered,
             count(*)::int n, sum(amount) amount
      from expenses
      where to_char(spent_on, 'YYYY-MM') <> to_char(created_at at time zone 'Asia/Manila', 'YYYY-MM')
      group by 1, 2 order by 1, 2`,
  },
];

const sql = postgres(url, { max: 1 });
const host = new URL(url).hostname.split('.')[0];
console.log(`Finance integrity check on ${host} (read-only)\n`);

let failed = 0;
await sql.begin('read only', async (t) => {
  for (const c of checks) {
    const rows = await c.query(t);
    const ok = rows.length === 0;
    if (!ok && c.level === 'FAIL') failed++;
    console.log(`${ok ? 'PASS' : c.level}  ${c.name} — ${rows.length} row(s)\n      ${c.rule}`);
    if (!ok) console.table(rows.slice(0, 20));
    if (rows.length > 20) console.log(`      … ${rows.length - 20} more`);
  }
});
await sql.end();

console.log(failed ? `\n${failed} check(s) FAILED` : '\nNo FAIL checks.');
process.exit(failed ? 1 : 0);
