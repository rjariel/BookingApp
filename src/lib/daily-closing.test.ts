import { describe, expect, it } from 'vitest';
import {
  buildSnapshot,
  type ClosingInputs,
  calendarClosingStatus,
  changesSinceSubmit,
  evaluateClosing,
  exceedsTolerance,
  forStaff,
  isIntegrityBlocked,
  recheckDecision,
  submissionStatus,
} from './daily-closing';

const DAY = '2026-12-10';
const TODAY = '2026-12-16';

/** A balanced day: ₱500 cash booking, Cash In logged, EOD matches expected. */
function day(overrides: Partial<ClosingInputs> = {}): ClosingInputs {
  return {
    date: DAY,
    today: TODAY,
    sales: 500,
    received: 500,
    cash: 500,
    nonCash: 0,
    nonCashByMode: [],
    expenses: 0,
    cashExpenses: 0,
    withdrawals: 0,
    advancesOut: 0,
    repayments: 0,
    cashInRecorded: 500,
    startCash: 1000,
    expectedCash: 1500,
    reported: 1500,
    eodReportCount: 1,
    eodFilings: [{ staffName: 'Joel', filedAt: '2026-12-10T12:00:00Z', notes: null }],
    eodEdit: null,
    bookings: [
      {
        id: 'b1',
        client: 'Ana',
        status: 'completed',
        total: 500,
        paid: 500,
        ledgerPaid: 500,
        sessionToday: true,
        collectedToday: 500,
      },
    ],
    payments: [
      {
        id: 'p1',
        bookingId: 'b1',
        client: 'Ana',
        amount: 500,
        mode: 'Cash',
        paidAt: '2026-12-10T03:00:00Z',
        createdAt: '2026-12-10T03:00:00Z',
        createdDay: DAY,
      },
    ],
    expenseList: [],
    withdrawalList: [],
    cashInList: [{ id: 'c1', amount: 500, source: 'Ana', createdDay: DAY }],
    pendingEdits: [],
    overpayments: [],
    ...overrides,
  };
}

const codes = (input: ClosingInputs, tolerance = 0) =>
  evaluateClosing(input, tolerance).issues.map((i) => i.code);

describe('evaluateClosing: outcomes', () => {
  it('all clear → clear, auto-approved on submit', () => {
    const e = evaluateClosing(day(), 0);
    expect(e.issues).toEqual([]);
    expect(e.outcome).toBe('clear');
    expect(e.cashVariance).toBe(0);
    expect(submissionStatus(e.outcome)).toBe('approved');
  });

  it('a day with no activity at all needs no EOD and is clear', () => {
    const e = evaluateClosing(
      day({
        sales: 0,
        received: 0,
        cash: 0,
        cashInRecorded: 0,
        reported: null,
        eodReportCount: 0,
        eodFilings: [],
        expectedCash: 1000,
        bookings: [],
        payments: [],
        cashInList: [],
      }),
      0,
    );
    expect(e.outcome).toBe('clear');
  });

  it('a ₱3 short count → review (not blocked), variance −3', () => {
    const e = evaluateClosing(day({ reported: 1497 }), 0);
    expect(e.outcome).toBe('review');
    expect(e.cashVariance).toBe(-3);
    expect(e.issues.map((i) => i.code)).toEqual(['cash_variance']);
    expect(submissionStatus(e.outcome)).toBe('needs_review');
  });

  it('a variance within the tolerance still auto-approves', () => {
    expect(evaluateClosing(day({ reported: 1497 }), 5).outcome).toBe('clear');
    expect(evaluateClosing(day({ reported: 1494.99 }), 5).outcome).toBe('review');
  });

  it('pending change requests → review, even when the cash balances', () => {
    const e = evaluateClosing(
      day({
        pendingEdits: [
          { id: 'r1', kind: 'expense', label: 'Expense', requestedBy: 'Joel', href: '/x' },
        ],
      }),
      0,
    );
    expect(e.outcome).toBe('review');
    expect(e.issues.map((i) => i.code)).toEqual(['pending_edits']);
  });

  it('pending requests plus a variance → review with both listed', () => {
    expect(
      codes(
        day({
          reported: 1497,
          pendingEdits: [
            { id: 'r1', kind: 'cash_report', label: 'EOD', requestedBy: 'J', href: '' },
          ],
        }),
      ),
    ).toEqual(['cash_variance', 'pending_edits']);
  });

  it('a missing EOD on a day with money blocks submit, as a step to take', () => {
    const e = evaluateClosing(day({ reported: null, eodReportCount: 0, eodFilings: [] }), 0);
    expect(e.outcome).toBe('blocked');
    expect(submissionStatus(e.outcome)).toBeNull();
    expect(isIntegrityBlocked(e)).toBe(false);
  });

  it('two EOD reports for one day is a critical integrity issue', () => {
    const e = evaluateClosing(day({ eodReportCount: 2 }), 0);
    expect(e.outcome).toBe('blocked');
    expect(isIntegrityBlocked(e)).toBe(true);
  });

  it('a booking whose paid amount differs from its ledger is critical', () => {
    const b = day().bookings[0];
    if (!b) throw new Error('fixture');
    const e = evaluateClosing(day({ bookings: [{ ...b, paid: 600 }] }), 0);
    expect(e.outcome).toBe('blocked');
    expect(e.issues[0]?.code).toBe('ledger_mismatch');
  });

  it('negative expenses and zero withdrawals are impossible amounts', () => {
    expect(
      codes(
        day({
          expenseList: [
            {
              id: 'e1',
              amount: -5,
              category: 'Supplies',
              description: null,
              mode: null,
              createdDay: DAY,
            },
          ],
        }),
      ),
    ).toContain('impossible_amount');
    expect(
      codes(day({ withdrawalList: [{ id: 'w1', amount: 0, reason: 'Bank', createdDay: DAY }] })),
    ).toContain('impossible_amount');
  });

  it('a future day can’t be closed; today can', () => {
    expect(evaluateClosing(day({ date: '2026-12-17' }), 0).outcome).toBe('blocked');
    expect(evaluateClosing(day({ date: TODAY }), 0).outcome).toBe('clear');
  });
});

describe('evaluateClosing: booking and record checks', () => {
  it('cash on bookings with no Cash In logged → review', () => {
    expect(codes(day({ cashInRecorded: 0, cashInList: [] }))).toEqual(['cash_in_mismatch']);
  });

  it('GCash payments with no cash are clear (bank is system-reported, not reconciled)', () => {
    const e = evaluateClosing(
      day({
        cash: 0,
        nonCash: 500,
        nonCashByMode: [{ mode: 'GCash', amount: 500 }],
        cashInRecorded: 0,
        cashInList: [],
        expectedCash: 1000,
        reported: 1000,
        payments: [{ ...(day().payments[0] as ClosingInputs['payments'][number]), mode: 'GCash' }],
      }),
      0,
    );
    expect(e.outcome).toBe('clear');
  });

  it('flags a double-entered booking payment and repeated expenses', () => {
    const p = day().payments[0] as ClosingInputs['payments'][number];
    const twice = day({
      payments: [p, { ...p, id: 'p2', createdAt: '2026-12-10T03:01:00Z' }],
    });
    expect(codes(twice)).toContain('possible_duplicate');
    const exp = {
      id: 'e1',
      amount: 100,
      category: 'Food',
      description: 'Lunch',
      mode: 'Cash',
      createdDay: DAY,
    };
    expect(codes(day({ expenseList: [exp, { ...exp, id: 'e2' }] }))).toContain(
      'possible_duplicate',
    );
  });

  it('payments of the same amount far apart are not duplicates', () => {
    const p = day().payments[0] as ClosingInputs['payments'][number];
    expect(
      codes(day({ payments: [p, { ...p, id: 'p2', createdAt: '2026-12-10T05:00:00Z' }] })),
    ).not.toContain('possible_duplicate');
  });

  it('a completed session with a balance → review; partially paid upcoming advance does not', () => {
    const b = day().bookings[0] as ClosingInputs['bookings'][number];
    expect(codes(day({ bookings: [{ ...b, total: 800 }] }))).toContain('completed_unpaid');
    expect(
      codes(day({ bookings: [{ ...b, total: 800, status: 'confirmed', sessionToday: false }] })),
    ).not.toContain('completed_unpaid');
  });

  it('cancelled/rebooked deposits and open sessions are info only', () => {
    const b = day().bookings[0] as ClosingInputs['bookings'][number];
    const e = evaluateClosing(
      day({
        bookings: [
          {
            ...b,
            id: 'b2',
            client: 'Ben',
            status: 'cancelled',
            collectedToday: 0,
            total: 999,
            paid: 300,
            ledgerPaid: 300,
          },
          {
            ...b,
            id: 'b3',
            client: 'Cy',
            status: 'confirmed',
            collectedToday: 0,
            total: 499,
            paid: 0,
            ledgerPaid: 0,
          },
          b,
        ],
      }),
      0,
    );
    expect(e.outcome).toBe('clear');
    expect(e.issues.map((i) => i.code).sort()).toEqual(['deposit_kept', 'session_open']);
  });

  it('entries recorded on a later day are noted, not flagged', () => {
    const e = evaluateClosing(
      day({
        expenseList: [
          {
            id: 'e1',
            amount: 50,
            category: 'Food',
            description: null,
            mode: 'GCash',
            createdDay: '2026-12-11',
          },
        ],
        expenses: 50,
      }),
      0,
    );
    expect(e.outcome).toBe('clear');
    expect(e.issues.map((i) => i.code)).toEqual(['late_entry']);
  });

  it('no starting cash → can’t check, review', () => {
    expect(codes(day({ startCash: null, expectedCash: null }))).toEqual(['cash_unverified']);
  });
});

describe('exceedsTolerance', () => {
  it('compares in centavos', () => {
    expect(exceedsTolerance(0, 0)).toBe(false);
    expect(exceedsTolerance(0.004, 0)).toBe(false);
    expect(exceedsTolerance(0.01, 0)).toBe(true);
    expect(exceedsTolerance(-3, 3)).toBe(false);
    expect(exceedsTolerance(3.01, 3)).toBe(true);
  });
});

describe('staff never get expected cash, the variance or net sales', () => {
  it('forStaff strips them, and admin-only issue detail', () => {
    const input = day({ reported: 1497 });
    const snap = buildSnapshot(input, evaluateClosing(input, 0));
    expect(snap.expected?.expectedCash).toBe(1500);
    expect(snap.issues[0]?.adminDetail).toContain('1,500');
    const staff = forStaff(snap);
    expect(staff.expected).toBeNull();
    expect(staff.cashVariance).toBeNull();
    expect(staff.totals.net).toBeNull();
    expect(staff.issues[0]?.adminDetail).toBeUndefined();
    expect(JSON.stringify(staff)).not.toContain('1,500');
    expect(JSON.stringify(staff)).not.toContain('1500');
    // What staff entered and the day's money stay visible.
    expect(staff.eod.reported).toBe(1497);
    expect(staff.totals.cash).toBe(500);
  });
});

describe('snapshot stays as submitted', () => {
  it('changesSinceSubmit lists what moved after an approved edit', () => {
    const before = buildSnapshot(day(), evaluateClosing(day(), 0));
    const later = day({ expenses: 100, cashExpenses: 100, expectedCash: 1400 });
    const now = buildSnapshot(later, evaluateClosing(later, 0));
    expect(before.totals.expenses).toBe(0); // the frozen copy is untouched
    expect(changesSinceSubmit(before, now, false).map((c) => c.label)).toEqual(['Expenses']);
    expect(changesSinceSubmit(before, now, true).map((c) => c.label)).toEqual([
      'Expenses',
      'Expected cash',
      'Cash variance',
    ]);
  });
});

describe('recheckDecision (after an admin correction)', () => {
  const snap = (d: ClosingInputs) => buildSnapshot(d, evaluateClosing(d, 0));
  // ₱949 recorded as cash but paid by GCash: the count is ₱949 under expected.
  const wrongMethod = snap(
    day({ received: 1449, cash: 1449, expectedCash: 2449, cashInRecorded: 500 }),
  );
  const corrected = snap(day({ received: 1449, cash: 500, nonCash: 949 }));

  it('cash switched to GCash clears the variance, so the closing is approved', () => {
    expect(wrongMethod.cashVariance).toBe(-949);
    expect(corrected.cashVariance).toBe(0);
    expect(recheckDecision(wrongMethod, corrected, false)).toBe('approve');
  });
  it('never approves a closing for the admin who submitted it', () => {
    expect(recheckDecision(wrongMethod, corrected, true)).toBe('update');
  });
  it('still off after the correction: new figures, still waiting', () => {
    const partly = snap(day({ received: 1449, cash: 600, nonCash: 849, expectedCash: 1600 }));
    expect(recheckDecision(wrongMethod, partly, false)).toBe('update');
  });
  it('keeps it when nothing about the day moved, or it is now blocked', () => {
    expect(recheckDecision(wrongMethod, wrongMethod, false)).toBe('keep');
    expect(recheckDecision(wrongMethod, snap(day({ eodReportCount: 2 })), false)).toBe('keep');
  });
});

describe('calendarClosingStatus', () => {
  const base = {
    date: DAY,
    today: TODAY,
    closing: null,
    integrityBlocked: false,
    hasActivity: true,
  };
  it('maps submitted closings straight through', () => {
    expect(calendarClosingStatus({ ...base, closing: 'approved' })).toBe('approved');
    expect(calendarClosingStatus({ ...base, closing: 'needs_review' })).toBe('needs_review');
  });
  it('not submitted, blocked and quiet days', () => {
    expect(calendarClosingStatus(base)).toBe('not_submitted');
    expect(calendarClosingStatus({ ...base, integrityBlocked: true })).toBe('blocked');
    expect(calendarClosingStatus({ ...base, hasActivity: false })).toBe('quiet');
    expect(calendarClosingStatus({ ...base, date: '2026-12-20' })).toBe('quiet');
  });
  it('a submitted closing wins over live blocked data (it is history)', () => {
    expect(calendarClosingStatus({ ...base, closing: 'approved', integrityBlocked: true })).toBe(
      'approved',
    );
  });
});
