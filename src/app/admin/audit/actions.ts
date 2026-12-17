'use server';

import { eq } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { auth } from '@/auth';
import { db } from '@/db';
import { cashReports, monthlyOpeningCash } from '@/db/schema';
import { logActivity } from '@/lib/activity-log';
import { isOpeningCashTracked, OPENING_CASH_START_MONTH } from '@/lib/audit';
import { lockKey } from '@/lib/db-lock';
import { requireModule } from '@/lib/permissions';
import { recheckWaitingClosings } from '@/lib/services/closing-recheck';
import { phDateStr, validDateParam } from '@/lib/timezone';

export type ActionResult<T = void> = { ok: true; data: T } | { ok: false; error: string };

const openingCashSchema = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Invalid month.'),
  amount: z.coerce
    .number({ message: 'Enter an amount.' })
    .min(0, 'Amount must be 0 or greater.')
    .max(99_999_999.99, 'Amount is too large.'),
  notes: z.string().trim().max(500, 'Notes are too long.').optional(),
});

/**
 * Record (or correct) the physical cash counted in the studio at the start
 * of a month. Admin only — this is the owners' base for the month's audit.
 */
export async function setMonthlyOpeningCash(formData: FormData): Promise<ActionResult> {
  const actorId = await requireModule('cashflow');
  const session = await auth();
  if (session?.user?.role !== 'admin') return { ok: false, error: 'Admin access required.' };

  const parsed = openingCashSchema.safeParse({
    month: formData.get('month'),
    amount: formData.get('amount'),
    notes: formData.get('notes') || undefined,
  });
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid input.' };
  }

  const { month, amount, notes } = parsed.data;
  // Earlier months predate this feature and are left as-is; future months
  // can't have been counted yet.
  if (!isOpeningCashTracked(month)) {
    return { ok: false, error: `Opening cash is tracked from ${OPENING_CASH_START_MONTH} onward.` };
  }
  if (month > phDateStr().slice(0, 7)) {
    return { ok: false, error: 'You can only record opening cash for this month or earlier.' };
  }
  const monthStart = `${month}-01`;
  const values = { amount: amount.toFixed(2), notes: notes || null, setBy: actorId };

  const [row] = await db
    .insert(monthlyOpeningCash)
    .values({ month: monthStart, ...values })
    .onConflictDoUpdate({ target: monthlyOpeningCash.month, set: values })
    .returning({ id: monthlyOpeningCash.id });

  await logActivity({
    actorId,
    action: 'update',
    entityType: 'monthly_opening_cash',
    entityId: row?.id ?? null,
    summary: { month, amount, notes: notes || null },
  });

  revalidatePath('/admin/audit');
  return { ok: true, data: undefined };
}

const eodOverrideSchema = z.object({
  date: z.string().refine((v) => validDateParam(v) !== null, 'Invalid date.'),
  amount: z.coerce
    .number({ message: 'Enter an amount.' })
    .min(0, 'Amount must be 0 or greater.')
    .max(99_999_999.99, 'Amount is too large.'),
  reason: z
    .string()
    .trim()
    .min(3, 'Say why you are changing it (e.g. "typo, confirmed with Joel").')
    .max(500, 'Reason is too long.'),
});

/**
 * Admin override of a day's EOD cash count, after auditing the day and
 * confirming the real figure with the staff. Corrects the day's report, or
 * files one when staff never did. The staff's first figure is kept in
 * `original_amount`, and the day is locked against staff resubmission.
 */
export async function overrideDayEod(formData: FormData): Promise<ActionResult> {
  const actorId = await requireModule('cashflow');
  const session = await auth();
  if (session?.user?.role !== 'admin') return { ok: false, error: 'Admin access required.' };

  const parsed = eodOverrideSchema.safeParse({
    date: formData.get('date'),
    amount: formData.get('amount'),
    reason: formData.get('reason'),
  });
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid input.' };
  }
  const { date, amount, reason } = parsed.data;
  if (date > phDateStr()) return { ok: false, error: "You can't set the EOD for a future day." };

  const edit = {
    amountReported: amount.toFixed(2),
    editedBy: actorId,
    editedAt: new Date(),
    editReason: reason,
  };
  // Takes turns per day with the staff EOD submit, so a double submit can't
  // file two reports for one day.
  const result = await db.transaction(async (tx) => {
    await lockKey(tx, `eod:${date}`);
    const existing = await tx
      .select({
        id: cashReports.id,
        amountReported: cashReports.amountReported,
        originalAmount: cashReports.originalAmount,
      })
      .from(cashReports)
      .where(eq(cashReports.date, date));
    if (existing.length > 1) return { ok: false as const };
    const [report] = existing;
    if (report) {
      await tx
        .update(cashReports)
        .set({ ...edit, originalAmount: report.originalAmount ?? report.amountReported })
        .where(eq(cashReports.id, report.id));
      return { ok: true as const, report, reportId: report.id };
    }
    const [row] = await tx
      .insert(cashReports)
      .values({ date, staffId: actorId, ...edit })
      .returning({ id: cashReports.id });
    return { ok: true as const, report: null, reportId: row?.id ?? null };
  });
  if (!result.ok) {
    return {
      ok: false,
      error: 'This day has more than one EOD report. Fix it in Cashflow first.',
    };
  }
  const { report, reportId } = result;

  await logActivity({
    actorId,
    action: 'eod_override',
    entityType: 'cash_report',
    entityId: reportId,
    summary: {
      date,
      from: report ? parseFloat(report.amountReported) : null,
      to: amount,
      reason,
    },
  });
  await recheckWaitingClosings(actorId);

  revalidatePath('/admin/audit');
  revalidatePath('/admin/cashflow');
  revalidatePath('/admin/finances');
  return { ok: true, data: undefined };
}
