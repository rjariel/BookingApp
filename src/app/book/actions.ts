'use server';

import { and, eq, gte, sql } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { z } from 'zod';
import { db } from '@/db';
import { activityLog, bookingReceipts, bookings, clients, packages } from '@/db/schema';
import { logActivity } from '@/lib/activity-log';
import type { StartTimeStatus } from '@/lib/availability';
import { loadBookableStartTimes, loadStartTimeOptions } from '@/lib/online-availability';
import {
  BOOKING_REQUESTS_PER_HOUR,
  checkReceiptDataUrl,
  isBookableDate,
  normalizePhMobile,
} from '@/lib/online-booking';
import { getOnlineBookingSettings } from '@/lib/store-settings';
import { fmtPhDate, fmtPhTime, phDateStr } from '@/lib/timezone';

// Public, unauthenticated actions behind `/book`. Everything a client sends is
// re-checked here: the package, the start time against live availability, and
// the receipt image. Nothing touches the payment ledger — the claimed amount is
// only recorded as a claim until staff verify the receipt.

export type PublicResult<T = void> = { ok: true; data: T } | { ok: false; error: string };

const CLOSED = 'Online booking is not open right now. Please message the studio.';

async function loadPublicPackage(packageId: string) {
  const [pkg] = await db
    .select({
      id: packages.id,
      name: packages.name,
      price: packages.price,
      durationMin: packages.durationMin,
    })
    .from(packages)
    .where(and(eq(packages.id, packageId), eq(packages.active, true)))
    .limit(1);
  // Packages with no studio time (e.g. print-only visits) aren't booked online.
  return pkg && pkg.durationMin > 0 ? pkg : null;
}

// ── getStartTimes ──────────────────────────────────────────────────────

export type StartTimeChoice = { startsAt: string; status: StartTimeStatus };

export async function getStartTimes(
  date: string,
  packageId: string,
): Promise<PublicResult<StartTimeChoice[]>> {
  const settings = await getOnlineBookingSettings();
  if (!settings.enabled) return { ok: false, error: CLOSED };
  if (!isBookableDate(date, phDateStr())) return { ok: false, error: 'Pick a valid date.' };
  if (!z.string().uuid().safeParse(packageId).success) {
    return { ok: false, error: 'Pick a package first.' };
  }

  const pkg = await loadPublicPackage(packageId);
  if (!pkg) return { ok: false, error: 'That package is no longer available.' };

  const options = await loadStartTimeOptions(db, date, pkg.durationMin);
  return {
    ok: true,
    data: options.map((o) => ({ startsAt: o.startsAt.toISOString(), status: o.status })),
  };
}

// ── submitOnlineBooking ────────────────────────────────────────────────

const submitSchema = z.object({
  packageId: z.string().uuid('Pick a package.'),
  date: z.string().min(1, 'Pick a date.'),
  startsAt: z.string().datetime({ offset: true, message: 'Pick a time.' }),
  name: z.string().trim().min(2, 'Enter your name.').max(120, 'Name is too long.'),
  phone: z.string().trim().min(1, 'Enter your mobile number.'),
  email: z.string().trim().min(1, 'Enter your email.').email('Enter a valid email.'),
  notes: z.string().trim().max(1000, 'Notes are too long (1,000 characters max).').optional(),
  amount: z.coerce
    .number({ message: 'Enter the amount you sent.' })
    .positive('Enter the amount you sent.')
    .max(1_000_000, 'Check the amount you sent.'),
  receipt: z.string(),
});

export type SubmittedBooking = {
  packageName: string;
  date: string;
  time: string;
  amount: number;
};

async function clientIp(): Promise<string> {
  const h = await headers();
  return h.get('x-real-ip') ?? h.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown';
}

export async function submitOnlineBooking(
  formData: FormData,
): Promise<PublicResult<SubmittedBooking>> {
  // Honeypot: a field people never see. Bots fill it; give them a generic error.
  if (String(formData.get('website') ?? '') !== '') {
    return { ok: false, error: 'Something went wrong. Please try again.' };
  }

  const settings = await getOnlineBookingSettings();
  if (!settings.enabled) return { ok: false, error: CLOSED };

  const parsed = submitSchema.safeParse({
    packageId: formData.get('packageId'),
    date: formData.get('date'),
    startsAt: formData.get('startsAt'),
    name: formData.get('name'),
    phone: formData.get('phone'),
    email: formData.get('email') ?? '',
    notes: formData.get('notes') || undefined,
    amount: formData.get('amount'),
    receipt: formData.get('receipt') ?? '',
  });
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the form and try again.' };
  }
  const input = parsed.data;

  const phone = normalizePhMobile(input.phone);
  if (!phone) return { ok: false, error: 'Enter a PH mobile number, e.g. 0917 123 4567.' };

  const receipt = checkReceiptDataUrl(input.receipt);
  if (!receipt.ok) return { ok: false, error: receipt.error };

  if (!isBookableDate(input.date, phDateStr())) return { ok: false, error: 'Pick a valid date.' };
  const startsAt = new Date(input.startsAt);
  if (phDateStr(startsAt) !== input.date) return { ok: false, error: 'Pick a time again.' };

  // Spam guard: a few requests per IP per hour, counted from the activity log.
  const ip = await clientIp();
  const [recent] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(activityLog)
    .where(
      and(
        eq(activityLog.action, 'online_booking'),
        sql`${activityLog.summary}->>'ip' = ${ip}`,
        gte(activityLog.createdAt, new Date(Date.now() - 3_600_000)),
      ),
    );
  if ((recent?.n ?? 0) >= BOOKING_REQUESTS_PER_HOUR) {
    return {
      ok: false,
      error: 'Too many booking requests from this connection. Please try again later.',
    };
  }

  const pkg = await loadPublicPackage(input.packageId);
  if (!pkg) return { ok: false, error: 'That package is no longer available.' };

  let bookingId: string;
  try {
    bookingId = await db.transaction(async (tx) => {
      // One online booking at a time, so two clients can't both take the
      // last free slot between the check and the insert.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('online_booking'))`);

      const open = await loadBookableStartTimes(tx, input.date, pkg.durationMin);
      if (!open.some((d) => d.getTime() === startsAt.getTime())) {
        throw new SlotTakenError();
      }

      const [client] = await tx
        .insert(clients)
        .values({ name: input.name, phone, email: input.email || null })
        .returning({ id: clients.id });
      if (!client) throw new Error('Failed to save your details.');

      const [booking] = await tx
        .insert(bookings)
        .values({
          clientId: client.id,
          packageId: pkg.id,
          startsAt,
          endsAt: new Date(startsAt.getTime() + pkg.durationMin * 60_000),
          status: 'pending',
          amountTotal: pkg.price,
          amountPaid: '0',
          paymentStatus: 'unpaid',
          notes: input.notes || null,
          createdBy: null,
        })
        .returning({ id: bookings.id });
      if (!booking) throw new Error('Failed to save your booking.');

      await tx.insert(bookingReceipts).values({
        bookingId: booking.id,
        image: input.receipt,
        claimedAmount: input.amount.toFixed(2),
      });

      return booking.id;
    });
  } catch (err) {
    if (err instanceof SlotTakenError) {
      return { ok: false, error: 'Sorry, that time was just taken. Please pick another time.' };
    }
    console.error('[book] submit failed', err);
    return { ok: false, error: 'We couldn’t save your booking. Please try again.' };
  }

  await logActivity({
    actorId: null,
    action: 'online_booking',
    entityType: 'booking',
    entityId: bookingId,
    summary: { ip, packageId: pkg.id, claimedAmount: input.amount },
  });

  revalidatePath('/admin');
  revalidatePath('/admin/bookings');
  return {
    ok: true,
    data: {
      packageName: pkg.name,
      date: fmtPhDate.format(startsAt),
      time: fmtPhTime.format(startsAt),
      amount: input.amount,
    },
  };
}

class SlotTakenError extends Error {}
