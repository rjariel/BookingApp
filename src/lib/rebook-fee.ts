import { and, asc, eq, isNotNull } from 'drizzle-orm';
import { db } from '@/db';
import { addons } from '@/db/schema';

export type RebookFeeAddon = {
  id: string;
  name: string;
  price: string;
  pricePercent: string | null;
};

/**
 * The add-on charged when a booking is rebooked: the active percentage add-on
 * (Settings → Add-ons, e.g. "Rescheduling fee", 50% of package). A name with
 * "resched" or "rebook" wins if there are several. Null when there is none.
 */
export async function loadRebookFeeAddon(): Promise<RebookFeeAddon | null> {
  const rows = await db
    .select({
      id: addons.id,
      name: addons.name,
      price: addons.price,
      pricePercent: addons.pricePercent,
    })
    .from(addons)
    .where(and(eq(addons.active, true), isNotNull(addons.pricePercent)))
    .orderBy(asc(addons.name));
  return rows.find((r) => /resched|rebook/i.test(r.name)) ?? rows[0] ?? null;
}

export const NO_REBOOK_FEE_ADDON =
  'Add a Rescheduling fee add-on first (Add-ons → New add-on, priced as a % of the package).';
