import 'server-only';
import { eq } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { db } from '@/db';
import { dailyClosings } from '@/db/schema';
import { logActivity } from '@/lib/activity-log';
import {
  buildSnapshot,
  type ClosingSnapshot,
  changesSinceSubmit,
  evaluateClosing,
  recheckDecision,
} from '@/lib/daily-closing';
import { lockKey } from '@/lib/db-lock';
import { loadClosingInputs, loadClosingTolerance } from '@/lib/services/daily-closing';

/**
 * Run the checks again on every closing waiting for an admin, after an admin
 * corrected a record or decided a change request (e.g. a payment switched from
 * Cash to GCash, so that money no longer belongs in the drawer). A closing
 * whose checks now all pass is approved automatically, as if it had been
 * submitted after the fix; otherwise it keeps waiting, with today's numbers.
 * What was first submitted stays in the activity log. Every waiting day is
 * checked, not only the corrected one, because expected cash carries over to
 * the next day.
 *
 * Call it after the correction is committed, and only for admin actions: a
 * plain new entry by staff never approves a closing. The correction is already
 * saved, so a failure here is logged and leaves the closing as it was
 * (returns false).
 */
export async function recheckWaitingClosings(actorId: string): Promise<boolean> {
  try {
    const waiting = await db
      .select({ id: dailyClosings.id, date: dailyClosings.date })
      .from(dailyClosings)
      .where(eq(dailyClosings.status, 'needs_review'));
    if (waiting.length === 0) return true;
    const tolerance = await loadClosingTolerance();
    let touched = false;
    for (const { id, date } of waiting) {
      touched = (await recheckOne(id, date, tolerance, actorId)) || touched;
    }
    if (touched) {
      revalidatePath('/admin/finances');
      revalidatePath('/admin/audit');
    }
    return true;
  } catch (error) {
    console.error('[daily-closing] recheck after a correction failed', error);
    return false;
  }
}

async function recheckOne(
  id: string,
  date: string,
  tolerance: number,
  actorId: string,
): Promise<boolean> {
  const result = await db.transaction(async (tx) => {
    // Takes turns with submits of the same day, and with an admin's review (row lock).
    await lockKey(tx, `closing:${date}`);
    const [row] = await tx
      .select()
      .from(dailyClosings)
      .where(eq(dailyClosings.id, id))
      .for('update')
      .limit(1);
    if (row?.status !== 'needs_review') return null;
    const input = (await loadClosingInputs(date, date)).get(date);
    if (!input) return null;

    const before = row.snapshot as unknown as ClosingSnapshot;
    const now = buildSnapshot(input, evaluateClosing(input, tolerance));
    const decision = recheckDecision(before, now, row.submittedBy === actorId);
    if (decision === 'keep') return null;
    const snapshot: ClosingSnapshot = { ...now, recheckedAt: new Date().toISOString() };
    await tx
      .update(dailyClosings)
      .set({
        snapshot: snapshot as unknown as Record<string, unknown>,
        ...(decision === 'approve' && { status: 'approved' as const, autoApproved: true }),
      })
      .where(eq(dailyClosings.id, id));
    return { before, now, decision };
  });
  if (!result) return false;

  await logActivity({
    actorId,
    action: 'closing_rechecked',
    entityType: 'daily_closing',
    entityId: id,
    summary: {
      date,
      changes: changesSinceSubmit(result.before, result.now, true),
      before: result.before,
    },
  });
  if (result.decision === 'approve') {
    await logActivity({
      actorId: null,
      action: 'closing_auto_approved',
      entityType: 'daily_closing',
      entityId: id,
      summary: { date, note: 'All checks passed after the correction' },
    });
  }
  return true;
}
