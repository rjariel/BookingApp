'use server';

import { eq } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { db } from '@/db';
import { storeSettings } from '@/db/schema';
import { logActivity } from '@/lib/activity-log';
import { requireAdmin } from '@/lib/auth-utils';

export async function saveOnlineBooking(
  _: unknown,
  formData: FormData,
): Promise<{ ok?: true; error?: string }> {
  const actorId = await requireAdmin();
  const enabled = formData.get('enabled') === 'on';

  const [existing] = await db.select({ id: storeSettings.id }).from(storeSettings).limit(1);
  if (existing) {
    await db
      .update(storeSettings)
      .set({ onlineBookingEnabled: enabled })
      .where(eq(storeSettings.id, existing.id));
  } else {
    await db.insert(storeSettings).values({ onlineBookingEnabled: enabled });
  }

  await logActivity({
    actorId,
    action: 'update_online_booking',
    entityType: 'store_settings',
    summary: { enabled },
  });

  revalidatePath('/admin/settings/online-booking');
  revalidatePath('/book');
  return { ok: true };
}
