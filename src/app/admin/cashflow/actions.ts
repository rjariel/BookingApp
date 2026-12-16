'use server';

import { and, eq, gte, inArray, isNotNull, lt } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { auth } from '@/auth';
import { db } from '@/db';
import {
  bookings,
  cashAdvances,
  cashIncome,
  cashReports,
  cashWithdrawals,
  clients,
  packages,
  storeSettings,
} from '@/db/schema';
import { logActivity } from '@/lib/activity-log';
import { loadDailyBookingPayments } from '@/lib/booking-payments';
import { lockKey, REPEAT_ERROR, repeatSince, sameValue } from '@/lib/db-lock';
import { requireModule } from '@/lib/permissions';
import { validDateParam } from '@/lib/timezone';

export type ActionResult<T = void> = { ok: true; data: T } | { ok: false; error: string };

// ── Submit EOD cash report (staff + admin) ─────────────────────────────
const cashReportSchema = z.object({
  date: z.string().min(1, 'Date is required'),
  amountReported: z.coerce.number().min(0, 'Amount must be 0 or greater'),
  notes: z.string().max(1000).optional(),
});

export async function submitCashReport(formData: FormData): Promise<ActionResult<{ id: string }>> {
  const actorId = await requireModule('cashflow');

  const raw = cashReportSchema.safeParse({
    date: formData.get('date'),
    amountReported: formData.get('amountReported'),
    notes: formData.get('notes') || undefined,
  });
  if (!raw.success) return { ok: false, error: raw.error.issues[0]?.message ?? 'Invalid input.' };

  const { date, amountReported, notes } = raw.data;

  // Checks and insert take turns per day (shared with Audit → Edit EOD), so a
  // double submit can't file two reports for the same day.
  const result = await db.transaction(async (tx) => {
    await lockKey(tx, `eod:${date}`);
    // An admin confirmed this day's count on the Audit page: only an admin can change it now.
    const [locked] = await tx
      .select({ id: cashReports.id })
      .from(cashReports)
      .where(and(eq(cashReports.date, date), isNotNull(cashReports.editedBy)))
      .limit(1);
    if (locked) {
      return {
        ok: false as const,
        error: "An admin has confirmed this day's EOD. Ask an admin to change it.",
      };
    }

    // First save only. A saved report changes through `submitCashEdit` (edit-actions.ts),
    // so the first count is never silently overwritten.
    const [existing] = await tx
      .select({ id: cashReports.id })
      .from(cashReports)
      .where(and(eq(cashReports.staffId, actorId), eq(cashReports.date, date)))
      .limit(1);
    if (existing) {
      return {
        ok: false as const,
        error:
          "You already submitted this day's EOD. Use Edit on it in Transactions to correct it.",
      };
    }

    const [row] = await tx
      .insert(cashReports)
      .values({
        date,
        staffId: actorId,
        amountReported: String(amountReported),
        notes: notes ?? null,
      })
      .returning({ id: cashReports.id });
    return row
      ? { ok: true as const, id: row.id }
      : { ok: false as const, error: 'Failed to save report.' };
  });
  if (!result.ok) return result;
  const reportId = result.id;

  await logActivity({
    actorId,
    action: 'create',
    entityType: 'cash_report',
    entityId: reportId,
    summary: { date, amountReported },
  });

  revalidatePath('/admin/cashflow');
  revalidatePath('/admin/finances');
  return { ok: true, data: { id: reportId } };
}

// ── Record a withdrawal (staff + admin) ────────────────────────────────
const withdrawalSchema = z.object({
  date: z.string().min(1, 'Date is required'),
  amount: z.coerce.number().positive('Amount must be greater than 0'),
  reason: z.string().min(1, 'Reason is required').max(500),
  notes: z.string().max(1000).optional(),
});

export async function createWithdrawal(formData: FormData): Promise<ActionResult<{ id: string }>> {
  const actorId = await requireModule('cashflow');

  const raw = withdrawalSchema.safeParse({
    date: formData.get('date'),
    amount: formData.get('amount'),
    reason: formData.get('reason'),
    notes: formData.get('notes') || undefined,
  });
  if (!raw.success) return { ok: false, error: raw.error.issues[0]?.message ?? 'Invalid input.' };

  const { date, amount, reason, notes } = raw.data;

  const row = await db.transaction(async (tx) => {
    await lockKey(tx, `cash_withdrawal:${actorId}`);
    const [repeat] = await tx
      .select({ id: cashWithdrawals.id })
      .from(cashWithdrawals)
      .where(
        and(
          eq(cashWithdrawals.withdrawnBy, actorId),
          eq(cashWithdrawals.date, date),
          eq(cashWithdrawals.amount, String(amount)),
          eq(cashWithdrawals.reason, reason),
          sameValue(cashWithdrawals.notes, notes ?? null),
          gte(cashWithdrawals.createdAt, repeatSince()),
        ),
      )
      .limit(1);
    if (repeat) return 'repeat' as const;
    const [inserted] = await tx
      .insert(cashWithdrawals)
      .values({
        date,
        amount: String(amount),
        withdrawnBy: actorId,
        reason,
        notes: notes ?? null,
      })
      .returning({ id: cashWithdrawals.id });
    return inserted ?? null;
  });

  if (row === 'repeat') return { ok: false, error: REPEAT_ERROR };
  if (!row) return { ok: false, error: 'Failed to record withdrawal.' };

  await logActivity({
    actorId,
    action: 'create',
    entityType: 'cash_withdrawal',
    entityId: row.id,
    summary: { date, amount, reason },
  });

  revalidatePath('/admin/cashflow');
  revalidatePath('/admin/finances');
  return { ok: true, data: { id: row.id } };
}

// ── Bookings to pick as the income source (staff + admin) ─────────────
export type IncomeSourceOption = {
  bookingId: string;
  /** "Client - Package", the text saved into the income source. */
  label: string;
  /** Cash collected for this booking that day (0 if none or not yet). */
  cash: number;
};

/**
 * The bookings a day's cash income can come from: every session that day
 * (not cancelled / no-show / rebooked) plus any booking paid that day, e.g. a
 * deposit for a later session. Ones with cash that day first, then by name.
 */
export async function listIncomeSources(date: string): Promise<IncomeSourceOption[]> {
  await requireModule('cashflow');
  const day = validDateParam(date);
  if (!day) return [];

  const start = new Date(`${day}T00:00:00+08:00`);
  const end = new Date(start.getTime() + 86_400_000);
  const nextDay = new Date(`${day}T12:00:00+08:00`).getTime() + 86_400_000;
  const nextDayStr = new Date(nextDay).toISOString().slice(0, 10);

  const [sessions, paidByDay] = await Promise.all([
    db
      .select({ bookingId: bookings.id, client: clients.name, packageName: packages.name })
      .from(bookings)
      .leftJoin(clients, eq(bookings.clientId, clients.id))
      .leftJoin(packages, eq(bookings.packageId, packages.id))
      .where(
        and(
          gte(bookings.startsAt, start),
          lt(bookings.startsAt, end),
          inArray(bookings.status, ['pending', 'confirmed', 'completed']),
        ),
      ),
    loadDailyBookingPayments(day, nextDayStr),
  ]);

  const byId = new Map<string, IncomeSourceOption>();
  const labelFor = (client: string | null, pkg: string | null) =>
    [client ?? 'Walk-in', pkg].filter(Boolean).join(' - ');
  for (const b of sessions) {
    byId.set(b.bookingId, {
      bookingId: b.bookingId,
      label: labelFor(b.client, b.packageName),
      cash: 0,
    });
  }
  for (const p of paidByDay.get(day) ?? []) {
    const cash = p.byMode.find((m) => m.mode === 'Cash')?.amount ?? 0;
    const existing = byId.get(p.bookingId);
    if (existing) existing.cash = cash;
    else
      byId.set(p.bookingId, {
        bookingId: p.bookingId,
        label: labelFor(p.client, p.packageName),
        cash,
      });
  }
  // Bookings with cash that day first, since those are the ones to tick.
  return [...byId.values()].sort(
    (a, b) => Number(b.cash > 0) - Number(a.cash > 0) || a.label.localeCompare(b.label),
  );
}

// ── Record cash income (staff + admin) ─────────────────────────────────
const incomeSchema = z.object({
  date: z.string().min(1, 'Date is required'),
  amount: z.coerce.number().positive('Amount must be greater than 0'),
  source: z.string().min(1, 'Source is required').max(500),
  notes: z.string().max(1000).optional(),
});

export async function createIncomeEntry(formData: FormData): Promise<ActionResult<{ id: string }>> {
  const actorId = await requireModule('cashflow');

  const raw = incomeSchema.safeParse({
    date: formData.get('date'),
    amount: formData.get('amount'),
    source: formData.get('source'),
    notes: formData.get('notes') || undefined,
  });
  if (!raw.success) return { ok: false, error: raw.error.issues[0]?.message ?? 'Invalid input.' };

  const { date, amount, source, notes } = raw.data;

  const row = await db.transaction(async (tx) => {
    await lockKey(tx, `cash_income:${actorId}`);
    const [repeat] = await tx
      .select({ id: cashIncome.id })
      .from(cashIncome)
      .where(
        and(
          eq(cashIncome.recordedBy, actorId),
          eq(cashIncome.date, date),
          eq(cashIncome.amount, String(amount)),
          eq(cashIncome.source, source),
          sameValue(cashIncome.notes, notes ?? null),
          gte(cashIncome.createdAt, repeatSince()),
        ),
      )
      .limit(1);
    if (repeat) return 'repeat' as const;
    const [inserted] = await tx
      .insert(cashIncome)
      .values({
        date,
        amount: String(amount),
        source,
        recordedBy: actorId,
        notes: notes ?? null,
      })
      .returning({ id: cashIncome.id });
    return inserted ?? null;
  });

  if (row === 'repeat') return { ok: false, error: REPEAT_ERROR };
  if (!row) return { ok: false, error: 'Failed to record income.' };

  await logActivity({
    actorId,
    action: 'create',
    entityType: 'cash_income',
    entityId: row.id,
    summary: { date, amount, source },
  });

  revalidatePath('/admin/cashflow');
  revalidatePath('/admin/finances');
  return { ok: true, data: { id: row.id } };
}

// ── Record a staff cash advance or repayment (admin only, for now) ────
const cashAdvanceSchema = z.object({
  date: z.string().min(1, 'Date is required'),
  staffId: z.string().uuid('Select a staff member'),
  type: z.enum(['advance', 'repayment']),
  amount: z.coerce.number().positive('Amount must be greater than 0'),
  reason: z.string().max(500).optional(),
  notes: z.string().max(1000).optional(),
});

export async function createCashAdvanceEntry(
  formData: FormData,
): Promise<ActionResult<{ id: string }>> {
  const actorId = await requireModule('cashflow');
  const session = await auth();
  if (session?.user?.role !== 'admin') return { ok: false, error: 'Admin access required.' };

  const raw = cashAdvanceSchema.safeParse({
    date: formData.get('date'),
    staffId: formData.get('staffId'),
    type: formData.get('type'),
    amount: formData.get('amount'),
    reason: formData.get('reason') || undefined,
    notes: formData.get('notes') || undefined,
  });
  if (!raw.success) return { ok: false, error: raw.error.issues[0]?.message ?? 'Invalid input.' };

  const { date, staffId, type, amount, reason, notes } = raw.data;

  const row = await db.transaction(async (tx) => {
    await lockKey(tx, `cash_advance:${actorId}`);
    const [repeat] = await tx
      .select({ id: cashAdvances.id })
      .from(cashAdvances)
      .where(
        and(
          eq(cashAdvances.recordedBy, actorId),
          eq(cashAdvances.staffId, staffId),
          eq(cashAdvances.type, type),
          eq(cashAdvances.date, date),
          eq(cashAdvances.amount, String(amount)),
          sameValue(cashAdvances.reason, reason ?? null),
          sameValue(cashAdvances.notes, notes ?? null),
          gte(cashAdvances.createdAt, repeatSince()),
        ),
      )
      .limit(1);
    if (repeat) return 'repeat' as const;
    const [inserted] = await tx
      .insert(cashAdvances)
      .values({
        date,
        staffId,
        type,
        amount: String(amount),
        reason: reason ?? null,
        recordedBy: actorId,
        notes: notes ?? null,
      })
      .returning({ id: cashAdvances.id });
    return inserted ?? null;
  });

  if (row === 'repeat') return { ok: false, error: REPEAT_ERROR };
  if (!row) return { ok: false, error: 'Failed to record entry.' };

  await logActivity({
    actorId,
    action: 'create',
    entityType: 'cash_advance',
    entityId: row.id,
    summary: { date, staffId, type, amount },
  });

  revalidatePath('/admin/cashflow');
  revalidatePath('/admin/finances');
  return { ok: true, data: { id: row.id } };
}

// ── Set the opening cash balance (admin only) ──────────────────────────
// Anchors "Cash in studio" to a real count as of a date, instead of
// assuming ₱0 at the start of time. See store_settings.opening_balance*.
const openingBalanceSchema = z.object({
  amount: z.coerce.number().min(0, 'Amount must be 0 or greater'),
  date: z.string().min(1, 'Date is required'),
});

export async function setOpeningBalance(formData: FormData): Promise<ActionResult> {
  const actorId = await requireModule('cashflow');
  const session = await auth();
  if (session?.user?.role !== 'admin') return { ok: false, error: 'Admin access required.' };

  const raw = openingBalanceSchema.safeParse({
    amount: formData.get('amount'),
    date: formData.get('date'),
  });
  if (!raw.success) return { ok: false, error: raw.error.issues[0]?.message ?? 'Invalid input.' };

  const { amount, date } = raw.data;

  const [existing] = await db.select({ id: storeSettings.id }).from(storeSettings).limit(1);

  if (existing) {
    await db
      .update(storeSettings)
      .set({ openingBalance: String(amount), openingBalanceDate: date })
      .where(eq(storeSettings.id, existing.id));
  } else {
    await db
      .insert(storeSettings)
      .values({ openingBalance: String(amount), openingBalanceDate: date });
  }

  await logActivity({
    actorId,
    action: 'update',
    entityType: 'store_settings',
    summary: { openingBalance: amount, openingBalanceDate: date },
  });

  revalidatePath('/admin/cashflow');
  revalidatePath('/admin/finances');
  return { ok: true, data: undefined };
}
