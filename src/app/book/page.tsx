import { and, asc, eq, gt } from 'drizzle-orm';
import type { Metadata } from 'next';
import { connection } from 'next/server';
import { db } from '@/db';
import { packageImages, packages } from '@/db/schema';
import { lastBookableDate } from '@/lib/online-booking';
import { packageImageUrl } from '@/lib/package-image';
import { getOnlineBookingSettings, getStudioProfile } from '@/lib/store-settings';
import { phDateStr } from '@/lib/timezone';
import BookingRequestForm from './_components/BookingRequestForm';

export async function generateMetadata(): Promise<Metadata> {
  const studio = await getStudioProfile();
  return { title: `Book a session · ${studio.studioName}` };
}

export default async function BookPage() {
  // Availability and settings change all the time: always render per request.
  await connection();
  const [studio, settings] = await Promise.all([getStudioProfile(), getOnlineBookingSettings()]);

  const rows = settings.enabled
    ? await db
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
        // Packages with no studio time (print-only visits) aren't booked online.
        .where(and(eq(packages.active, true), gt(packages.durationMin, 0)))
        .orderBy(asc(packages.price), asc(packages.name))
    : [];
  const offered = rows.map(({ imageUpdatedAt, ...p }) => ({
    ...p,
    imageUrl: imageUpdatedAt ? packageImageUrl(p.id, imageUpdatedAt) : null,
  }));

  const today = phDateStr();

  return (
    <main className="mx-auto w-full max-w-2xl px-4 pt-10 pb-16">
      <header className="mb-8 flex flex-col gap-1">
        <div className="flex items-center gap-2.5">
          {studio.logoUrl && (
            // biome-ignore lint/performance/noImgElement: arbitrary uploaded/data-URL logo, not a next/image-optimizable static asset
            <img src={studio.logoUrl} alt="" className="h-9 w-9 rounded-lg object-contain" />
          )}
          <p className="text-sm font-medium text-zinc-500 dark:text-zinc-400">
            {studio.studioName}
          </p>
        </div>
        <h1 className="text-2xl font-semibold tracking-tight">Book a session</h1>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          Pick a package and a time, then send your GCash payment screenshot to our Facebook page.
          We’ll confirm your booking once we’ve checked the payment.
        </p>
      </header>

      {!settings.enabled || offered.length === 0 ? (
        <div className="rounded-xl border border-zinc-200 p-5 text-sm text-zinc-600 dark:border-zinc-800 dark:text-zinc-400">
          Online booking isn’t open right now. Please message the studio to book a session.
        </div>
      ) : (
        <BookingRequestForm packages={offered} minDate={today} maxDate={lastBookableDate(today)} />
      )}
    </main>
  );
}
