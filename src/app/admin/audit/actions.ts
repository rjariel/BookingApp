'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { auth } from '@/auth';
import { db } from '@/db';
import { monthlyOpeningCash } from '@/db/schema';
import { logActivity } from '@/lib/activity-log';
import { isOpeningCashTracked, OPENING_CASH_START_MONTH } from '@/lib/audit';
import { requireModule } from '@/lib/permissions';
import { phDateStr } from '@/lib/timezone';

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
