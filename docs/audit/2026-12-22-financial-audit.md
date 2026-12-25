# Financial calculations audit — 2026-12-22

Scope: every money figure that reaches a screen or a report, checked against
the raw ledger. Data: staging (sanitized copy of production taken 2026-12-22)
plus read-only checks on production. Nothing in production was changed.

## Results matrix

| Calculation                          | Where                                         | Rule                                                 | Expected                             | Actual (before fix)                                                                                                           | Status                |
| ------------------------------------ | --------------------------------------------- | ---------------------------------------------------- | ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| Booking total                        | `lib/pricing.ts` `calcBookingTotal`           | package price + Σ(add-on qty × unit price), centavos | —                                    | 16 unit tests; DB: total ≥ add-ons on all 730 bookings                                                                        | ✅ Pass               |
| Percentage add-on (rescheduling fee) | `addonUnitPrice`                              | % × package price, rounded to centavos               | —                                    | correct, but can give half-pesos (₱574.50)                                                                                    | ⚠️ Policy question    |
| Amount paid / add-ons paid           | `booking-payments.ts` `recordBucketChange`    | running totals = Σ ledger rows per bucket            | 0 mismatches                         | 0 mismatches (prod + staging)                                                                                                 | ✅ Pass               |
| Payment status                       | `paymentStatusFor` + inline copies in actions | unpaid / partial / paid from paid vs total           | 0 mismatches                         | 0 mismatches                                                                                                                  | ✅ Pass               |
| Overpayment                          | `overpaidAmount`, `checkOverpayment`          | extra ≥ ₱0.01, note required at creation             | —                                    | 38 overpaid bookings on prod without a note (all but 4 predate the rule or came from payment edits, which allow it by design) | ⚠️ Data review        |
| Payment splits                       | `payment-splits.ts`                           | parts + rest = amount collected                      | —                                    | 10 unit tests                                                                                                                 | ✅ Pass               |
| **Reports → Expenses (month)**       | `services/reports.ts` `getMonthlyExpenses`    | Σ expenses by **spent-on** date                      | Sep ₱28,048                          | **₱9,800** (by entry date, UTC month)                                                                                         | ❌ **Fixed**          |
| **Reports → Net Profit (month)**     | `getMonthlyReport`                            | sales − expenses                                     | Oct **+₱46,244**                     | **−₱8,004**                                                                                                                   | ❌ **Fixed**          |
| Reports → Salaries                   | `getMonthlySalaries`                          | —                                                    | (none: salaries are Salary expenses) | +₱31,000/month estimate from today's profiles, added to every month on top of recorded Salary expenses                        | ❌ **Removed**        |
| Reports → Withdrawals                | `getMonthlyExpenses`                          | not an expense (as the daily table and Audit say)    | excluded                             | included                                                                                                                      | ❌ **Fixed**          |
| Reports → trend chart expenses       | `getMonthlyTrend`                             | by spent-on date                                     | —                                    | by entry date (UTC)                                                                                                           | ❌ **Fixed**          |
| Reports → income                     | `getMonthlyIncome` / `loadDailySales`         | Σ payments on max(PH paid day, PH session day)       | SQL total                            | equal, every month Jul–Dec                                                                                                    | ✅ Pass               |
| Reports → Packages Breakdown         | `getPackagesTally`                            | sums to month income                                 | income                               | equal                                                                                                                         | ✅ Pass               |
| Reports → daily table                | `getDailyIncome`                              | sums to month cards                                  | cards                                | equal after fix                                                                                                               | ✅ Pass               |
| Finance Overview balance             | `finances/_views/Overview.tsx`                | opening + in − expenses − withdrawals, by spent-on   | —                                    | uses spent-on                                                                                                                 | ✅ Pass (code review) |
| Expected drawer cash / variance      | `lib/audit.ts`, `lib/daily-closing.ts`        | start cash + cash in − cash out                      | —                                    | 64 unit tests; not yet reconciled against stored closings                                                                     | ⏳ Next pass          |
| Peso formatting                      | `audit/_components/shared.tsx` `fmt`          | −₱352.00, no −0                                      | —                                    | 4 unit tests                                                                                                                  | ✅ Pass               |

### Reports Net Profit, before vs after (staging = production figures)

| Month             | Income     | Reports showed | Correct    | Off by   |
| ----------------- | ---------- | -------------- | ---------- | -------- |
| 2026-07           | ₱86,586.99 | ₱33,564.99     | ₱64,564.99 | −₱31,000 |
| 2026-08           | ₱76,445.03 | ₱24,337.03     | ₱55,337.03 | −₱31,000 |
| 2026-09           | ₱89,027.00 | ₱48,227.00     | ₱60,979.00 | −₱12,752 |
| 2026-10           | ₱84,735.00 | −₱8,004.00     | ₱46,244.00 | −₱54,248 |
| 2026-11           | ₱66,935.00 | ₱11,648.00     | ₱42,648.00 | −₱31,000 |
| 2026-12 (to 22nd) | ₱89,473.00 | ₱38,486.00     | ₱69,535.00 | −₱31,049 |

Causes: the ₱31,000 payroll estimate every month; 13 September expenses
(₱18,248) entered in October; October's ₱5,000 and December's ₱49
withdrawals counted as expenses.

## Other findings

1. **New booking silently caps the add-ons payment** (`bookings/actions.ts`
   `createBooking`, `Math.min(addonsAmountPaid, addonsTotal)`). Typing ₱600
   for ₱500 of add-ons records ₱500 and drops ₱100 without a message. The
   add-ons form on an existing booking allows a confirmed overpayment instead.
   _Proposed:_ treat it like the package payment (confirm + note) or refuse.
2. **Changing a booking's package** keeps percentage add-ons at the old
   package's price and doesn't re-check overpayment. No affected rows today.
   _Question:_ should the rescheduling fee follow the new package?
3. **Odd centavos on prod:** payments ₱149.02 (`2609b9a3`), ₱498.99
   (`e9dcfd6f`), ₱499.01 (`cfd83d74`) look like typos; ₱574.50 is a real 50%
   fee on ₱1,149. These explain the stray centavos in the totals.
4. **Payments vs booking totals (₱495,899.02 vs ₱495,095.50):** explained, not
   a bug. Overpaid ₱6,394.53 − unpaid balances ₱5,591.01 = ₱803.52. Includes
   ₱2,200.01 extra on 4 cancelled bookings (totals of ₱149 with ₱699–₱1,049
   paid) worth checking.
5. **Migrations:** `0002` and `0012` aren't in prod's `__drizzle_migrations`
   (hashes differ; files edited after being applied). Their schema is present,
   and `drizzle-kit migrate` skips them (older timestamps), so no action.

## Tests added

- `src/lib/report-math.test.ts` — 8 unit tests: PH month bounds (time-zone
  independent, Dec→Jan, last-day boundary), net profit centavo exactness.
- `src/lib/services/reports.reconcile.test.ts` — 13 reconciliation tests that
  run the real Reports code against a database and compare with independent
  SQL (income, expenses, net per month; daily table and trend sum to the
  cards; Packages Breakdown sums to income). Skipped unless
  `RECONCILE_DATABASE_URL` is set. **Old code: 12 of 13 fail. Fixed: 13/13.**
- `scripts/finance-integrity.mts` — read-only invariant check (5 FAIL + 4 WARN
  checks). Production: all FAIL checks pass.

## Commands

```bash
npx tsx --env-file=.env.staging scripts/finance-integrity.mts
RECONCILE_DATABASE_URL=<staging url> npx vitest run src/lib/services/reports.reconcile.test.ts
```
