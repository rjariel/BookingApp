'use server';

import { and, asc, eq, sql } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { auth } from '@/auth';
import { db } from '@/db';
import { activityLog, dailyClosings, storeSettings, users } from '@/db/schema';
import { logActivity } from '@/lib/activity-log';
import {
  buildSnapshot,
  type CalendarClosingStatus,
  type ClosingOutcome,
  type ClosingSnapshot,
  type ClosingStatus,
  calendarClosingStatus,
  changesSinceSubmit,
  evaluateClosing,
  forStaff,
  hasDayActivity,
  isIntegrityBlocked,
  submissionStatus,
} from '@/lib/daily-closing';
import { lockKey } from '@/lib/db-lock';
import { requireModule } from '@/lib/permissions';
import { addDays } from '@/lib/services/audit-days';
import { recheckWaitingClosings } from '@/lib/services/closing-recheck';
import {
  loadClosingInputs,
  loadClosings,
  loadClosingTolerance,
} from '@/lib/services/daily-closing';
import { phDateStr, validDateParam } from '@/lib/timezone';

// Daily Closing (Finance → Daily Closing, and the Audit calendar). Every
// export is a Server Action, so each checks access itself. The server
// recomputes the checks on every submit: nothing the browser sends decides the
// outcome. Staff never receive expected cash, the variance or net sales.

export type ActionResult<T = void> = { ok: true; data: T } | { ok: false; error: string };

async function viewer() {
  const actorId = await requireModule('cashflow');
  const session = await auth();
  return { actorId, isAdmin: session?.user?.role === 'admin' };
}

const dateSchema = z.string().refine((v) => validDateParam(v) !== null, 'Invalid date.');

export type ClosingChange = { label: string; from: number | null; to: number | null };

export interface ClosingHistoryItem {
  action: string;
  actor: string | null;
  at: string;
  note: string | null;
  /** Figures a recheck moved (admins only: includes expected cash and the variance). */
  changes: ClosingChange[];
}

export interface ClosingView {
  date: string;
  today: string;
  isAdmin: boolean;
  /** Live checks, as of now. */
  live: ClosingSnapshot;
  outcome: ClosingOutcome;
  /** Whether this viewer may submit now (not submitted, or sent back; not blocked). */
  canSubmit: boolean;
  /** What submitting now would do. */
  submitResult: 'approved' | 'needs_review' | null;
  tolerance: number;
  closing: null | {
    id: string;
    status: ClosingStatus;
    autoApproved: boolean;
    submittedBy: string | null;
    submittedAt: string;
    submitNote: string | null;
    reviewedBy: string | null;
    reviewedAt: string | null;
    reviewNote: string | null;
    /** As submitted (frozen). */
    snapshot: ClosingSnapshot;
    /** Figures that moved since it was submitted. */
    changes: ClosingChange[];
    /** The viewer submitted it (so they can't review it). */
    own: boolean;
  };
  history: ClosingHistoryItem[];
}

/** One day's Daily Closing: live checks, the submitted closing (if any), its history. */
export async function getDailyClosing(date: string): Promise<ActionResult<ClosingView>> {
  const { actorId, isAdmin } = await viewer();
  const parsed = dateSchema.safeParse(date);
  if (!parsed.success) return { ok: false, error: 'Invalid date.' };

  const [inputs, closings, tolerance] = await Promise.all([
    loadClosingInputs(date, date),
    loadClosings(date, date),
    loadClosingTolerance(),
  ]);
  const input = inputs.get(date);
  if (!input) return { ok: false, error: 'Could not load this day.' };
  const evaluation = evaluateClosing(input, tolerance);
  const liveFull = buildSnapshot(input, evaluation);
  const row = closings.get(date) ?? null;

  const history = row
    ? await db
        .select({
          action: activityLog.action,
          actor: users.name,
          at: activityLog.createdAt,
          summary: activityLog.summary,
        })
        .from(activityLog)
        .leftJoin(users, eq(activityLog.actorId, users.id))
        .where(and(eq(activityLog.entityType, 'daily_closing'), eq(activityLog.entityId, row.id)))
        .orderBy(asc(activityLog.createdAt))
    : [];

  const shape = (s: ClosingSnapshot) => (isAdmin ? s : forStaff(s));
  const submitted = row ? (row.snapshot as unknown as ClosingSnapshot) : null;

  return {
    ok: true,
    data: {
      date,
      today: input.today,
      isAdmin,
      live: shape(liveFull),
      outcome: evaluation.outcome,
      canSubmit: evaluation.outcome !== 'blocked' && (!row || row.status === 'rejected'),
      submitResult: submissionStatus(evaluation.outcome),
      tolerance,
      closing:
        row && submitted
          ? {
              id: row.id,
              status: row.status,
              autoApproved: row.autoApproved,
              submittedBy: row.submittedByName,
              submittedAt: row.submittedAt.toISOString(),
              submitNote: row.submitNote,
              reviewedBy: row.reviewedByName,
              reviewedAt: row.reviewedAt?.toISOString() ?? null,
              reviewNote: row.reviewNote,
              snapshot: shape(submitted),
              changes: changesSinceSubmit(submitted, liveFull, isAdmin),
              own: row.submittedBy === actorId,
            }
          : null,
      history: history.map((h) => {
        const summary = (h.summary ?? {}) as Record<string, unknown>;
        const note = typeof summary.note === 'string' ? summary.note : null;
        const changes =
          isAdmin && Array.isArray(summary.changes) ? (summary.changes as ClosingChange[]) : [];
        return { action: h.action, actor: h.actor, at: h.at.toISOString(), note, changes };
      }),
    },
  };
}

// ── Submit ──────────────────────────────────────────────────────────────
const submitSchema = z.object({
  date: dateSchema,
  note: z.string().trim().max(500, 'Note is too long.').optional(),
});

/**
 * Submit a day's closing. The checks run again here: all clear → approved
 * automatically; anything to review (a variance, pending change requests) →
 * waits for an admin; a critical issue → refused. One closing per day: a
 * second submit is refused unless an admin sent the first back.
 */
export async function submitDailyClosing(
  formData: FormData,
): Promise<ActionResult<{ status: 'approved' | 'needs_review' }>> {
  const { actorId } = await viewer();
  const parsed = submitSchema.safeParse({
    date: formData.get('date'),
    note: formData.get('note') || undefined,
  });
  if (!parsed.success)
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid input.' };
  const { date, note } = parsed.data;

  const result = await db.transaction(async (tx) => {
    // Submits of one day take turns, so a double click can't file it twice.
    await lockKey(tx, `closing:${date}`);
    const [existing] = await tx
      .select({ id: dailyClosings.id, status: dailyClosings.status })
      .from(dailyClosings)
      .where(eq(dailyClosings.date, date))
      .limit(1);
    if (existing && existing.status !== 'rejected') {
      return { error: 'This day’s closing was already submitted.' } as const;
    }

    const [inputs, tolerance] = await Promise.all([
      loadClosingInputs(date, date),
      loadClosingTolerance(),
    ]);
    const input = inputs.get(date);
    if (!input) return { error: 'Could not load this day.' } as const;
    const evaluation = evaluateClosing(input, tolerance);
    const status = submissionStatus(evaluation.outcome);
    if (!status) {
      const first = evaluation.issues.find((i) => i.level === 'critical');
      return {
        error:
          `Can’t submit yet: ${first?.title ?? 'a critical issue'}. ${first?.detail ?? ''}`.trim(),
      } as const;
    }
    const snapshot = buildSnapshot(input, evaluation);
    const values = {
      status,
      autoApproved: status === 'approved',
      snapshot: snapshot as unknown as Record<string, unknown>,
      submittedBy: actorId,
      submittedAt: new Date(),
      submitNote: note ?? null,
      reviewedBy: null,
      reviewedAt: null,
      reviewNote: null,
    };
    if (existing) {
      await tx.update(dailyClosings).set(values).where(eq(dailyClosings.id, existing.id));
      return { id: existing.id, status, snapshot, resubmitted: true } as const;
    }
    const [row] = await tx
      .insert(dailyClosings)
      .values({ date, ...values })
      .returning({ id: dailyClosings.id });
    if (!row) return { error: 'Failed to submit.' } as const;
    return { id: row.id, status, snapshot, resubmitted: false } as const;
  });
  if ('error' in result) return { ok: false, error: result.error ?? 'Failed to submit.' };

  await logActivity({
    actorId,
    action: result.resubmitted ? 'closing_resubmitted' : 'closing_submitted',
    entityType: 'daily_closing',
    entityId: result.id,
    summary: {
      date,
      outcome: result.snapshot.outcome,
      status: result.status,
      note: note ?? null,
      cashVariance: result.snapshot.cashVariance,
      pendingEdits: result.snapshot.pendingEdits,
      issues: result.snapshot.issues.map((i) => ({ code: i.code, level: i.level })),
    },
  });
  if (result.status === 'approved') {
    await logActivity({
      actorId: null,
      action: 'closing_auto_approved',
      entityType: 'daily_closing',
      entityId: result.id,
      summary: { date, note: 'All checks passed' },
    });
  }
  revalidateClosing();
  return { ok: true, data: { status: result.status } };
}

// ── Admin review ────────────────────────────────────────────────────────
const reviewSchema = z.object({
  closingId: z.string().uuid('Invalid closing.'),
  decision: z.enum(['approve', 'reject']),
  note: z
    .string()
    .trim()
    .min(3, 'Write what you checked, or why it’s sent back (at least 3 characters).')
    .max(1000, 'Note is too long.'),
  acknowledge: z.literal('on').optional(),
});

/**
 * Admin: approve a closing that needs review (acknowledging its exceptions,
 * with a note), or send it back to staff. Approving a closing never approves
 * any change request: those stay in Finance → Approvals. Nobody reviews a
 * closing they submitted.
 */
export async function reviewDailyClosing(formData: FormData): Promise<ActionResult> {
  const { actorId, isAdmin } = await viewer();
  if (!isAdmin) return { ok: false, error: 'Admin access required.' };
  const parsed = reviewSchema.safeParse({
    closingId: formData.get('closingId'),
    decision: formData.get('decision'),
    note: formData.get('note') ?? '',
    acknowledge: formData.get('acknowledge') || undefined,
  });
  if (!parsed.success)
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid input.' };
  const { closingId, decision, note, acknowledge } = parsed.data;
  if (decision === 'approve' && acknowledge !== 'on') {
    return { ok: false, error: 'Tick the box to confirm you reviewed every exception.' };
  }

  const result = await db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(dailyClosings)
      .where(eq(dailyClosings.id, closingId))
      .for('update')
      .limit(1);
    if (!row) return { error: 'That closing no longer exists.' } as const;
    if (row.status !== 'needs_review')
      return { error: 'This closing was already reviewed.' } as const;
    if (row.submittedBy === actorId) {
      return { error: 'You submitted this closing, so another admin has to review it.' } as const;
    }
    await tx
      .update(dailyClosings)
      .set({
        status: decision === 'approve' ? 'approved' : 'rejected',
        reviewedBy: actorId,
        reviewedAt: new Date(),
        reviewNote: note,
      })
      .where(eq(dailyClosings.id, closingId));
    return { row } as const;
  });
  if ('error' in result) return { ok: false, error: result.error ?? 'Failed.' };

  const snapshot = result.row.snapshot as unknown as ClosingSnapshot;
  await logActivity({
    actorId,
    action: decision === 'approve' ? 'closing_approved' : 'closing_rejected',
    entityType: 'daily_closing',
    entityId: closingId,
    summary: {
      date: result.row.date,
      note,
      acknowledged:
        decision === 'approve'
          ? snapshot.issues.filter((i) => i.level !== 'info').map((i) => i.code)
          : null,
    },
  });
  revalidateClosing();
  return { ok: true, data: undefined };
}

/**
 * Admin: run the checks again on the waiting closings with the records as they
 * are now. Corrections do this by themselves; this covers a closing whose
 * records changed another way (e.g. a late entry).
 */
export async function recheckDailyClosings(): Promise<ActionResult> {
  const { actorId, isAdmin } = await viewer();
  if (!isAdmin) return { ok: false, error: 'Admin access required.' };
  if (!(await recheckWaitingClosings(actorId))) {
    return { ok: false, error: 'Could not check again. Try once more.' };
  }
  return { ok: true, data: undefined };
}

// ── Settings ────────────────────────────────────────────────────────────
const toleranceSchema = z.coerce
  .number({ message: 'Enter an amount.' })
  .min(0, 'Tolerance can’t be negative.')
  .max(10_000, 'Tolerance is too large.');

/** Admin: the cash variance (pesos) that still auto-approves. 0 = any variance goes to review. */
export async function setClosingTolerance(formData: FormData): Promise<ActionResult> {
  const { actorId, isAdmin } = await viewer();
  if (!isAdmin) return { ok: false, error: 'Admin access required.' };
  const parsed = toleranceSchema.safeParse(formData.get('tolerance'));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid.' };
  const value = parsed.data.toFixed(2);
  const before = await loadClosingTolerance();
  const [row] = await db.select({ id: storeSettings.id }).from(storeSettings).limit(1);
  if (row) {
    await db
      .update(storeSettings)
      .set({ closingVarianceTolerance: value })
      .where(eq(storeSettings.id, row.id));
  } else {
    await db.insert(storeSettings).values({ closingVarianceTolerance: value });
  }
  await logActivity({
    actorId,
    action: 'update',
    entityType: 'closing_tolerance',
    summary: { from: before, to: parsed.data },
  });
  revalidateClosing();
  return { ok: true, data: undefined };
}

// ── Calendar ────────────────────────────────────────────────────────────

export interface CalendarClosingDay {
  status: CalendarClosingStatus;
  /** Closing submitted, then figures changed. */
  changedSince: boolean;
}

/**
 * Daily Closing status for each day of a month's calendar grid (Mon–Sun rows),
 * for the Audit page. Status only: no amounts.
 */
export async function getClosingCalendar(
  year: number,
  month: number,
): Promise<Record<string, CalendarClosingDay>> {
  // Feeds the Audit calendar. Status only, no amounts, so staff with the Audit
  // module may see it too.
  await requireModule('audit');
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) return {};
  const first = `${year}-${String(month).padStart(2, '0')}-01`;
  const last = addDays(
    month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, '0')}-01`,
    -1,
  );
  const today = phDateStr();
  // Only past/present days need checking; future days are quiet.
  // biome-ignore lint/complexity/useMathMinMax: "YYYY-MM-DD" strings, not numbers
  const checkEnd = last < today ? last : today;

  const [inputs, closings, tolerance] = await Promise.all([
    first <= checkEnd ? loadClosingInputs(first, checkEnd) : Promise.resolve(new Map()),
    loadClosings(first, last),
    loadClosingTolerance(),
  ]);
  const out: Record<string, CalendarClosingDay> = {};
  for (let d = first; d <= last; d = addDays(d, 1)) {
    const closing = closings.get(d) ?? null;
    const input = inputs.get(d);
    const evaluation = input ? evaluateClosing(input, tolerance) : null;
    const changedSince =
      closing && input && evaluation
        ? changesSinceSubmit(
            closing.snapshot as unknown as ClosingSnapshot,
            buildSnapshot(input, evaluation),
            false,
          ).length > 0
        : false;
    out[d] = {
      status: calendarClosingStatus({
        date: d,
        today,
        closing: closing?.status ?? null,
        integrityBlocked: evaluation ? isIntegrityBlocked(evaluation) : false,
        hasActivity: input
          ? hasDayActivity({
              received: input.received,
              income: input.sales,
              expenses: input.expenses,
              withdrawals: input.withdrawals,
              reported: input.reported,
            })
          : false,
      }),
      changedSince,
    };
  }
  return out;
}

/** Closings waiting for an admin (for the tab badge). */
export async function countClosingsToReview(): Promise<number> {
  const { isAdmin } = await viewer();
  if (!isAdmin) return 0;
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(dailyClosings)
    .where(eq(dailyClosings.status, 'needs_review'));
  return row?.n ?? 0;
}

function revalidateClosing() {
  revalidatePath('/admin/finances');
  revalidatePath('/admin/audit');
}

/** Admin: closings waiting for review, oldest first (dates only). */
export async function listClosingsToReview(): Promise<
  { date: string; submittedBy: string | null }[]
> {
  const { isAdmin } = await viewer();
  if (!isAdmin) return [];
  return db
    .select({ date: dailyClosings.date, submittedBy: users.name })
    .from(dailyClosings)
    .leftJoin(users, eq(dailyClosings.submittedBy, users.id))
    .where(eq(dailyClosings.status, 'needs_review'))
    .orderBy(asc(dailyClosings.date));
}
