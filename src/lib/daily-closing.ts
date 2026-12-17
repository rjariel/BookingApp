/**
 * Daily Closing: the automated end-of-day check of one business day (PH
 * calendar date), and what happens when it is submitted. Pure logic only (no
 * I/O), unit tested in daily-closing.test.ts. The loader is
 * src/lib/services/daily-closing.ts; the actions are
 * src/app/admin/finances/closing-actions.ts.
 *
 * Every figure comes from the existing audit maths (src/lib/audit.ts,
 * src/lib/booking-payments.ts): nothing here recalculates cash or sales.
 *
 * Outcome of the checks:
 * - `blocked`  a critical issue (data that can't be reconciled, or a missing
 *              EOD count): submit is refused until it's fixed.
 * - `review`   submit is allowed; the closing waits for an admin (a cash
 *              variance over the tolerance, pending edit requests, …).
 * - `clear`    submit is allowed and the closing is approved automatically.
 *
 * Staff count the drawer blind: expected cash, the variance and net sales are
 * never sent to them (`forStaff`), and issue text they see carries no amount
 * that would reveal the expected figure (`adminDetail` holds it).
 */

import { VARIANCE_EPSILON } from '@/lib/audit';

export const CLOSING_SNAPSHOT_VERSION = 1;

export type IssueLevel = 'critical' | 'review' | 'info';

export type IssueCode =
  | 'future_day'
  | 'eod_missing'
  | 'eod_multiple'
  | 'ledger_mismatch'
  | 'impossible_amount'
  | 'cash_variance'
  | 'cash_unverified'
  | 'negative_expected_cash'
  | 'pending_edits'
  | 'cash_in_mismatch'
  | 'possible_duplicate'
  | 'completed_unpaid'
  | 'zero_expense'
  | 'session_open'
  | 'late_entry'
  | 'payment_no_method'
  | 'deposit_kept'
  | 'overpayment';

export interface ClosingIssue {
  code: IssueCode;
  level: IssueLevel;
  title: string;
  /** Plain words for whoever is closing the day; never an expected-cash amount. */
  detail: string;
  /** Admin-only addition (amounts that would undo the blind count). */
  adminDetail?: string;
  /**
   * A step to take, not broken data (no EOD yet, a day not over). Blocks
   * submit like a critical issue, but the calendar shows the day as not
   * submitted rather than blocked.
   */
  prerequisite?: boolean;
  /** Records it's about, to link to. */
  refs?: { label: string; href: string }[];
}

export interface ClosingBooking {
  id: string;
  client: string;
  status: string;
  /** Booking total (package + add-ons). */
  total: number;
  /** `bookings.amount_paid` (package + add-ons), what the booking page shows. */
  paid: number;
  /** Sum of every `booking_payments` row: the ledger behind every report. */
  ledgerPaid: number;
  /** The session is on this business day. */
  sessionToday: boolean;
  /** Net collected for it on this business day (all methods). */
  collectedToday: number;
}

export interface ClosingPayment {
  id: string;
  bookingId: string;
  client: string;
  amount: number;
  /** Method name; null = none recorded (counts as cash, like the drawer check). */
  mode: string | null;
  /** ISO timestamps. */
  paidAt: string;
  createdAt: string;
  /** PH calendar day the row was entered. */
  createdDay: string;
}

export interface ClosingExpense {
  id: string;
  amount: number;
  category: string;
  description: string | null;
  mode: string | null;
  createdDay: string;
}

export interface ClosingWithdrawal {
  id: string;
  amount: number;
  reason: string;
  createdDay: string;
}

export interface ClosingCashIn {
  id: string;
  amount: number;
  source: string;
  createdDay: string;
}

export interface ClosingPendingEdit {
  id: string;
  kind: string;
  label: string;
  requestedBy: string;
  href: string;
}

export interface ClosingEodFiling {
  staffName: string | null;
  filedAt: string;
  notes: string | null;
}

/** Everything the checks read for one day, loaded on the server. */
export interface ClosingInputs {
  date: string;
  /** Today, PH calendar. */
  today: string;
  /** Sales counted that day (Audit "Total paid"). */
  sales: number;
  /** Money collected that day, every method. */
  received: number;
  cash: number;
  nonCash: number;
  nonCashByMode: { mode: string; amount: number }[];
  expenses: number;
  cashExpenses: number;
  withdrawals: number;
  advancesOut: number;
  repayments: number;
  /** Cash in (`cash_income`) logged for the day: a manual tally of booking cash. */
  cashInRecorded: number;
  startCash: number | null;
  expectedCash: number | null;
  /** Manual EOD cash count (sum of the day's reports), null when none filed. */
  reported: number | null;
  eodReportCount: number;
  eodFilings: ClosingEodFiling[];
  /** Set when an admin corrected (or filed) the day's EOD. */
  eodEdit: { originalAmount: number | null; editedBy: string | null; reason: string | null } | null;
  bookings: ClosingBooking[];
  payments: ClosingPayment[];
  expenseList: ClosingExpense[];
  withdrawalList: ClosingWithdrawal[];
  cashInList: ClosingCashIn[];
  pendingEdits: ClosingPendingEdit[];
  overpayments: { bookingId: string; client: string; amount: number }[];
}

export type ClosingOutcome = 'clear' | 'review' | 'blocked';

export interface ClosingEvaluation {
  outcome: ClosingOutcome;
  issues: ClosingIssue[];
  /** Manual EOD − expected drawer cash; null when either is missing. */
  cashVariance: number | null;
  /** The tolerance the variance was checked against. */
  tolerance: number;
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const peso = (v: number) =>
  `₱${Math.abs(v).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const signed = (v: number) =>
  Math.abs(v) < VARIANCE_EPSILON ? peso(0) : `${v > 0 ? '+' : '−'}${peso(v)}`;
const bookingHref = (id: string) => `/admin/bookings/${id}`;

/** True when a variance is beyond the tolerance (both in pesos, compared in centavos). */
export function exceedsTolerance(variance: number, tolerance: number): boolean {
  const cents = Math.round(Math.abs(variance) * 100);
  const allowed = Math.round(Math.max(0, tolerance) * 100);
  return cents > allowed;
}

/** Rows sharing the same key, grouped (only groups of 2 or more). */
function duplicates<T>(rows: T[], key: (r: T) => string | null): T[][] {
  const groups = new Map<string, T[]>();
  for (const r of rows) {
    const k = key(r);
    if (k === null) continue;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  return [...groups.values()].filter((g) => g.length > 1);
}

/** Two payments of one booking count as a likely double entry when entered this close together. */
const DOUBLE_ENTRY_MS = 2 * 60_000;

/** Run every check for one day. */
export function evaluateClosing(input: ClosingInputs, tolerance: number): ClosingEvaluation {
  const issues: ClosingIssue[] = [];
  const add = (issue: ClosingIssue) => issues.push(issue);
  const dayOver = input.date < input.today;

  // ── Prerequisites ───────────────────────────────────────────────────
  if (input.date > input.today) {
    add({
      code: 'future_day',
      level: 'critical',
      prerequisite: true,
      title: 'This day hasn’t happened yet',
      detail: 'A day can be closed from the day itself onward.',
    });
  }

  const activity =
    Math.abs(input.received) >= VARIANCE_EPSILON ||
    Math.abs(input.sales) >= VARIANCE_EPSILON ||
    input.expenseList.length > 0 ||
    input.withdrawalList.length > 0 ||
    input.cashInList.length > 0 ||
    input.advancesOut > 0 ||
    input.repayments > 0;
  if (input.reported === null && activity) {
    add({
      code: 'eod_missing',
      level: 'critical',
      prerequisite: true,
      title: 'No EOD cash count yet',
      detail: 'Count the cash in the drawer and enter the EOD for this day, then submit.',
    });
  }

  // ── Critical: data that can't be reconciled ─────────────────────────
  if (input.eodReportCount > 1) {
    add({
      code: 'eod_multiple',
      level: 'critical',
      title: `${input.eodReportCount} EOD reports for one day`,
      detail:
        'A day has one drawer count. Ask an admin to correct the extra report in Finance → Transactions.',
    });
  }

  const mismatched = input.bookings.filter(
    (b) => Math.abs(round2(b.paid - b.ledgerPaid)) >= VARIANCE_EPSILON,
  );
  if (mismatched.length > 0) {
    add({
      code: 'ledger_mismatch',
      level: 'critical',
      title: 'Booking paid amount doesn’t match its payment history',
      detail:
        'The amount paid on the booking differs from its recorded payments, so the day’s money can’t be reconciled. Ask an admin to check the booking.',
      adminDetail: mismatched
        .map((b) => `${b.client}: booking ${peso(b.paid)}, payments ${peso(b.ledgerPaid)}`)
        .join(' · '),
      refs: mismatched.map((b) => ({ label: b.client, href: bookingHref(b.id) })),
    });
  }

  const impossible: string[] = [];
  for (const e of input.expenseList) {
    if (e.amount < 0) impossible.push(`Expense “${e.category}” is negative (${signed(e.amount)})`);
  }
  for (const w of input.withdrawalList) {
    if (w.amount <= 0) impossible.push(`Withdrawal “${w.reason}” is ${peso(w.amount)}`);
  }
  for (const c of input.cashInList) {
    if (c.amount <= 0) impossible.push(`Cash in “${c.source}” is ${peso(c.amount)}`);
  }
  for (const b of input.bookings) {
    if (b.ledgerPaid <= -VARIANCE_EPSILON) {
      impossible.push(`${b.client}: more was corrected away than was ever paid`);
    }
  }
  if (impossible.length > 0) {
    add({
      code: 'impossible_amount',
      level: 'critical',
      title: 'An amount that can’t be right',
      detail: `${impossible.join('. ')}. Correct it before closing the day.`,
    });
  }

  // ── Review: submit allowed, an admin looks at it ────────────────────
  const cashVariance =
    input.reported === null || input.expectedCash === null
      ? null
      : round2(input.reported - input.expectedCash);
  if (cashVariance !== null && exceedsTolerance(cashVariance, tolerance)) {
    add({
      code: 'cash_variance',
      level: 'review',
      title: 'Cash count differs from the records',
      detail:
        'The EOD count doesn’t match what the records say the drawer should hold. An admin will review it.',
      adminDetail: `EOD ${peso(input.reported ?? 0)} vs expected ${peso(input.expectedCash ?? 0)}: ${signed(cashVariance)}${
        tolerance > 0 ? ` (tolerance ${peso(tolerance)})` : ''
      }.`,
    });
  }
  if (input.reported !== null && input.expectedCash === null) {
    add({
      code: 'cash_unverified',
      level: 'review',
      title: 'Cash can’t be checked yet',
      detail:
        'There is no earlier EOD or opening cash count to work from, so an admin will check this count.',
    });
  }
  if (input.expectedCash !== null && input.expectedCash <= -VARIANCE_EPSILON) {
    add({
      code: 'negative_expected_cash',
      level: 'review',
      title: 'Records show more cash out than in',
      detail: 'A cash payment may be missing, or an expense or withdrawal recorded twice.',
      adminDetail: `Expected drawer cash is ${signed(input.expectedCash)}.`,
    });
  }
  if (input.pendingEdits.length > 0) {
    add({
      code: 'pending_edits',
      level: 'review',
      title: `${input.pendingEdits.length} change request${input.pendingEdits.length === 1 ? '' : 's'} waiting`,
      detail:
        'Saved values are used until each request is decided in Finance → Approvals. Approving the closing doesn’t approve them.',
      refs: input.pendingEdits.map((p) => ({ label: p.label, href: p.href })),
    });
  }
  // Same rule as the Audit drawer's "Close the day" check: Cash In logged for
  // the day should equal the cash taken on bookings.
  const cashInDiff = round2(input.cashInRecorded - input.cash);
  if (Math.abs(cashInDiff) >= VARIANCE_EPSILON) {
    add({
      code: 'cash_in_mismatch',
      level: 'review',
      title:
        input.cashInRecorded === 0 && input.cashInList.length === 0
          ? 'No Cash In logged'
          : 'Cash In doesn’t match booking cash',
      detail:
        input.cashInRecorded === 0 && input.cashInList.length === 0
          ? `Bookings took ${peso(input.cash)} in cash, but no Cash In was logged for the day.`
          : `Cash In logged ${peso(input.cashInRecorded)}; cash on bookings ${peso(input.cash)} (${peso(cashInDiff)} ${cashInDiff > 0 ? 'more' : 'less'}). Check for a missing or mistyped entry.`,
    });
  }

  const dupes: string[] = [];
  for (const g of duplicates(input.expenseList, (e) =>
    e.amount > 0
      ? `${e.category}|${e.amount.toFixed(2)}|${(e.description ?? '').trim().toLowerCase()}`
      : null,
  )) {
    dupes.push(`${g.length}× expense “${g[0]?.category}” ${peso(g[0]?.amount ?? 0)}`);
  }
  for (const g of duplicates(
    input.withdrawalList,
    (w) => `${w.amount.toFixed(2)}|${w.reason.trim().toLowerCase()}`,
  )) {
    dupes.push(`${g.length}× withdrawal ${peso(g[0]?.amount ?? 0)} (“${g[0]?.reason}”)`);
  }
  for (const g of duplicates(
    input.cashInList,
    (c) => `${c.amount.toFixed(2)}|${c.source.trim().toLowerCase()}`,
  )) {
    dupes.push(`${g.length}× cash in ${peso(g[0]?.amount ?? 0)} (“${g[0]?.source}”)`);
  }
  const dupePayments = new Set<string>();
  const positive = input.payments
    .filter((p) => p.amount > 0)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  for (let i = 1; i < positive.length; i++) {
    const a = positive[i - 1];
    const b = positive[i];
    if (!a || !b) continue;
    if (
      a.bookingId === b.bookingId &&
      a.amount.toFixed(2) === b.amount.toFixed(2) &&
      a.mode === b.mode &&
      Date.parse(b.createdAt) - Date.parse(a.createdAt) <= DOUBLE_ENTRY_MS
    ) {
      dupePayments.add(b.bookingId);
      dupes.push(`${b.client}: ${peso(b.amount)} ${b.mode ?? 'cash'} entered twice within 2 min`);
    }
  }
  if (dupes.length > 0) {
    add({
      code: 'possible_duplicate',
      level: 'review',
      title: 'Possible duplicate entries',
      detail: `${dupes.join('. ')}. Keep them if both are real.`,
      refs: [...dupePayments].map((id) => ({
        label: input.bookings.find((b) => b.id === id)?.client ?? 'Booking',
        href: bookingHref(id),
      })),
    });
  }

  const unpaid = input.bookings.filter(
    (b) =>
      b.sessionToday && b.status === 'completed' && round2(b.total - b.paid) >= VARIANCE_EPSILON,
  );
  if (unpaid.length > 0) {
    add({
      code: 'completed_unpaid',
      level: 'review',
      title: `${unpaid.length} completed session${unpaid.length === 1 ? '' : 's'} with a balance`,
      detail: unpaid.map((b) => `${b.client} owes ${peso(round2(b.total - b.paid))}`).join(' · '),
      refs: unpaid.map((b) => ({ label: b.client, href: bookingHref(b.id) })),
    });
  }

  const zero = input.expenseList.filter((e) => e.amount === 0);
  if (zero.length > 0) {
    add({
      code: 'zero_expense',
      level: 'review',
      title: 'Expense of ₱0.00',
      detail: zero
        .map((e) => `“${e.category}”${e.description ? ` (${e.description})` : ''}`)
        .join(', '),
    });
  }

  // ── Info: shown, doesn't change the outcome ─────────────────────────
  const open = input.bookings.filter(
    (b) => b.sessionToday && (b.status === 'pending' || b.status === 'confirmed'),
  );
  if (open.length > 0) {
    add({
      code: 'session_open',
      level: 'info',
      title: `${open.length} session${open.length === 1 ? '' : 's'} not marked done`,
      detail: `${open.map((b) => `${b.client} (${b.status})`).join(', ')}. ${
        dayOver ? 'Mark each completed or no-show on its booking.' : 'Mark each once it’s done.'
      }`,
      refs: open.map((b) => ({ label: b.client, href: bookingHref(b.id) })),
    });
  }

  const late = [
    ...input.payments.filter((p) => p.createdDay > input.date).map((p) => `${p.client} payment`),
    ...input.expenseList
      .filter((e) => e.createdDay > input.date)
      .map((e) => `expense “${e.category}”`),
    ...input.withdrawalList
      .filter((w) => w.createdDay > input.date)
      .map((w) => `withdrawal “${w.reason}”`),
    ...input.cashInList
      .filter((c) => c.createdDay > input.date)
      .map((c) => `cash in “${c.source}”`),
  ];
  if (late.length > 0) {
    add({
      code: 'late_entry',
      level: 'info',
      title: `${late.length} entr${late.length === 1 ? 'y' : 'ies'} recorded on a later day`,
      detail: `${late.join(', ')}. They count on this day.`,
    });
  }

  const noMethod = input.payments.filter((p) => p.mode === null && p.amount > 0);
  if (noMethod.length > 0) {
    add({
      code: 'payment_no_method',
      level: 'info',
      title: 'Payment with no method recorded',
      detail: `${noMethod.map((p) => p.client).join(', ')}: counted as cash.`,
      refs: [...new Set(noMethod.map((p) => p.bookingId))].map((id) => ({
        label: input.bookings.find((b) => b.id === id)?.client ?? 'Booking',
        href: bookingHref(id),
      })),
    });
  }

  const kept = input.bookings.filter(
    (b) =>
      b.sessionToday &&
      ['cancelled', 'no_show', 'rebooked'].includes(b.status) &&
      b.ledgerPaid >= VARIANCE_EPSILON,
  );
  if (kept.length > 0) {
    add({
      code: 'deposit_kept',
      level: 'info',
      title: 'Deposits kept on cancelled or moved sessions',
      detail: `${kept.map((b) => `${b.client} (${b.status.replace('_', '-')}) ${peso(b.ledgerPaid)}`).join(' · ')}. Deposits are non-refundable, so they stay in the day’s sales.`,
    });
  }

  if (input.overpayments.length > 0) {
    add({
      code: 'overpayment',
      level: 'info',
      title: 'Paid more than the total',
      detail: input.overpayments.map((o) => `${o.client} +${peso(o.amount)}`).join(' · '),
      refs: input.overpayments.map((o) => ({ label: o.client, href: bookingHref(o.bookingId) })),
    });
  }

  const outcome: ClosingOutcome = issues.some((i) => i.level === 'critical')
    ? 'blocked'
    : issues.some((i) => i.level === 'review')
      ? 'review'
      : 'clear';
  return { outcome, issues, cashVariance, tolerance };
}

/** The status a submission gets: all clear → approved, otherwise waits for an admin. */
export function submissionStatus(outcome: ClosingOutcome): 'approved' | 'needs_review' | null {
  if (outcome === 'blocked') return null;
  return outcome === 'clear' ? 'approved' : 'needs_review';
}

/** Blocked by broken data (not just a step still to take, like entering the EOD). */
export function isIntegrityBlocked(evaluation: Pick<ClosingEvaluation, 'issues'>): boolean {
  return evaluation.issues.some((i) => i.level === 'critical' && !i.prerequisite);
}

export type ClosingStatus = 'approved' | 'needs_review' | 'rejected';

/**
 * One day on the Audit calendar, as Daily Closing sees it:
 * - `approved`      closing approved (automatically or by an admin)
 * - `needs_review`  submitted, waiting for an admin
 * - `rejected`      sent back to staff: submit again
 * - `blocked`       not submitted, and broken data stops it being submitted
 * - `not_submitted` a day that's over (or today) with activity, not closed yet
 * - `quiet`         no activity and nothing submitted, or a future day
 */
export type CalendarClosingStatus = ClosingStatus | 'blocked' | 'not_submitted' | 'quiet';

export function calendarClosingStatus(args: {
  date: string;
  today: string;
  closing: ClosingStatus | null;
  /** The live checks found broken data (see `isIntegrityBlocked`). */
  integrityBlocked: boolean;
  /** Anything happened that day (money, expenses, an EOD count). */
  hasActivity: boolean;
}): CalendarClosingStatus {
  if (args.closing) return args.closing;
  if (args.date > args.today) return 'quiet';
  if (args.integrityBlocked) return 'blocked';
  return args.hasActivity ? 'not_submitted' : 'quiet';
}

// ── Snapshot ─────────────────────────────────────────────────────────────

/**
 * What a submission freezes. Later entries never change it; an admin's
 * correction refreshes it only while the closing waits for review (see
 * `recheckDecision`).
 */
export interface ClosingSnapshot {
  version: number;
  date: string;
  outcome: ClosingOutcome;
  totals: {
    sales: number;
    received: number;
    cash: number;
    nonCash: number;
    nonCashByMode: { mode: string; amount: number }[];
    expenses: number;
    cashExpenses: number;
    withdrawals: number;
    advancesOut: number;
    repayments: number;
    cashIn: number;
    net: number | null;
  };
  counts: {
    bookingsPaid: number;
    sessions: number;
    sessionsByStatus: Record<string, number>;
    expenses: number;
    withdrawals: number;
    cashIn: number;
  };
  eod: {
    reported: number | null;
    reports: number;
    filings: ClosingEodFiling[];
    edit: ClosingInputs['eodEdit'];
  };
  /** Admin-only (removed by `forStaff`). */
  expected: { startCash: number | null; expectedCash: number | null } | null;
  /** Admin-only (removed by `forStaff`). */
  cashVariance: number | null;
  tolerance: number;
  pendingEdits: number;
  issues: ClosingIssue[];
  /** ISO time the checks ran again after a correction; unset = as submitted. */
  recheckedAt?: string;
}

export function buildSnapshot(
  input: ClosingInputs,
  evaluation: ClosingEvaluation,
): ClosingSnapshot {
  const sessions = input.bookings.filter((b) => b.sessionToday);
  const sessionsByStatus: Record<string, number> = {};
  for (const b of sessions) sessionsByStatus[b.status] = (sessionsByStatus[b.status] ?? 0) + 1;
  return {
    version: CLOSING_SNAPSHOT_VERSION,
    date: input.date,
    outcome: evaluation.outcome,
    totals: {
      sales: round2(input.sales),
      received: round2(input.received),
      cash: round2(input.cash),
      nonCash: round2(input.nonCash),
      nonCashByMode: input.nonCashByMode,
      expenses: round2(input.expenses),
      cashExpenses: round2(input.cashExpenses),
      withdrawals: round2(input.withdrawals),
      advancesOut: round2(input.advancesOut),
      repayments: round2(input.repayments),
      cashIn: round2(input.cashInRecorded),
      net: round2(input.sales - input.expenses),
    },
    counts: {
      bookingsPaid: input.bookings.filter((b) => Math.abs(b.collectedToday) >= VARIANCE_EPSILON)
        .length,
      sessions: sessions.length,
      sessionsByStatus,
      expenses: input.expenseList.length,
      withdrawals: input.withdrawalList.length,
      cashIn: input.cashInList.length,
    },
    eod: {
      reported: input.reported,
      reports: input.eodReportCount,
      filings: input.eodFilings,
      edit: input.eodEdit,
    },
    expected: { startCash: input.startCash, expectedCash: input.expectedCash },
    cashVariance: evaluation.cashVariance,
    tolerance: evaluation.tolerance,
    pendingEdits: input.pendingEdits.length,
    issues: evaluation.issues,
  };
}

/**
 * The snapshot as staff may see it: no expected cash, variance or net sales,
 * and no admin-only issue detail. Applied on the server before anything is
 * sent to a staff browser.
 */
export function forStaff(snapshot: ClosingSnapshot): ClosingSnapshot {
  return {
    ...snapshot,
    totals: { ...snapshot.totals, net: null },
    expected: null,
    cashVariance: null,
    issues: redactIssues(snapshot.issues),
  };
}

export function redactIssues(issues: ClosingIssue[]): ClosingIssue[] {
  return issues.map(({ adminDetail: _, ...rest }) => rest);
}

/**
 * Figures that moved since the closing was submitted (a later approved edit,
 * a late entry), so a closed day shows what changed instead of silently
 * rewriting it. Only snapshot fields staff may see unless `admin`.
 */
export function changesSinceSubmit(
  before: ClosingSnapshot,
  now: ClosingSnapshot,
  admin: boolean,
): { label: string; from: number | null; to: number | null }[] {
  const out: { label: string; from: number | null; to: number | null }[] = [];
  const cmp = (label: string, from: number | null, to: number | null) => {
    if (from === null && to === null) return;
    if (from === null || to === null || Math.abs(from - to) >= VARIANCE_EPSILON) {
      out.push({ label, from, to });
    }
  };
  cmp('Sales (Total paid)', before.totals.sales, now.totals.sales);
  cmp('Cash received', before.totals.cash, now.totals.cash);
  cmp('GCash / bank received', before.totals.nonCash, now.totals.nonCash);
  cmp('Expenses', before.totals.expenses, now.totals.expenses);
  cmp('Withdrawals', before.totals.withdrawals, now.totals.withdrawals);
  cmp('Cash In logged', before.totals.cashIn, now.totals.cashIn);
  cmp('EOD cash count', before.eod.reported, now.eod.reported);
  if (admin) {
    cmp('Expected cash', before.expected?.expectedCash ?? null, now.expected?.expectedCash ?? null);
    cmp('Cash variance', before.cashVariance, now.cashVariance);
  }
  return out;
}

/**
 * A closing waits for review and an admin corrected something: what to do
 * with it, given its snapshot and the checks as of now.
 * - `keep`     nothing about it moved, or the day now has a critical issue.
 * - `approve`  every check passes: approved, like a clean submit.
 * - `update`   still needs a person: show the new figures. Also when the admin
 *              who made the correction submitted it (nobody clears their own).
 */
export function recheckDecision(
  before: ClosingSnapshot,
  now: ClosingSnapshot,
  ownClosing: boolean,
): 'keep' | 'approve' | 'update' {
  if (now.outcome === 'blocked') return 'keep';
  const issues = (s: ClosingSnapshot) =>
    s.issues
      .filter((i) => i.level !== 'info')
      .map((i) => `${i.code}|${i.detail}|${i.adminDetail ?? ''}`)
      .join('\n');
  if (changesSinceSubmit(before, now, true).length === 0 && issues(before) === issues(now)) {
    return 'keep';
  }
  return now.outcome === 'clear' && !ownClosing ? 'approve' : 'update';
}

/** Labels for the closing statuses, shared by Finance and the Audit calendar. */
export const CLOSING_STATUS_LABELS: Record<CalendarClosingStatus, string> = {
  approved: 'Approved',
  needs_review: 'Needs admin review',
  rejected: 'Sent back',
  blocked: 'Blocked',
  not_submitted: 'Not submitted',
  quiet: 'No activity',
};

/** Cash-flow movement that makes a day "active" on the calendar. */
export function hasDayActivity(d: {
  received: number;
  income: number;
  expenses: number;
  withdrawals: number;
  reported: number | null;
}): boolean {
  return (
    Math.abs(d.received) >= VARIANCE_EPSILON ||
    Math.abs(d.income) >= VARIANCE_EPSILON ||
    d.expenses > 0 ||
    d.withdrawals > 0 ||
    d.reported !== null
  );
}
