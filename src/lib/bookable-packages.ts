import 'server-only';
import { and, asc, eq, gt } from 'drizzle-orm';
import { db } from '@/db';
import { packageImages, packages } from '@/db/schema';

export type BookablePackageRow = {
  id: string;
  name: string;
  price: string;
  durationMin: number;
  details: string | null;
  imageUpdatedAt: Date | null;
};

/**
 * The packages a client can book online, in display order. `/book` and the
 * public home page both use this, so their package lists can never differ.
 * Packages with no studio time (print-only visits) aren't booked online.
 */
export async function loadBookablePackages(): Promise<BookablePackageRow[]> {
  return db
    .select({
      id: packages.id,
      name: packages.name,
      price: packages.price,
      durationMin: packages.durationMin,
      details: packages.details,
      imageUpdatedAt: packageImages.updatedAt,
    })
    .from(packages)
    .leftJoin(packageImages, eq(packageImages.packageId, packages.id))
    .where(and(eq(packages.active, true), gt(packages.durationMin, 0)))
    .orderBy(asc(packages.price), asc(packages.name));
}
