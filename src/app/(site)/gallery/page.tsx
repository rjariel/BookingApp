import type { Metadata } from 'next';
import { connection } from 'next/server';
import { getGallery } from '@/lib/gallery';
import { bookCta, fmtHours } from '@/lib/public-site';
import { getOnlineBookingSettings, getStoreHours } from '@/lib/store-settings';
import CtaLink from '../_components/CtaLink';
import SiteShell from '../_components/SiteShell';
import GalleryGrid from './GalleryGrid';

export const metadata: Metadata = {
  title: 'Gallery — The Studio',
  description:
    "See the range of moods and moments from The Studio's self-shoot sessions — solo, couples, friends, family, birthdays, graduations, anniversaries, and casual shoots.",
};

type Props = { searchParams: Promise<{ filter?: string | string[] }> };

export default async function GalleryPage({ searchParams }: Props) {
  await connection();
  const [gallery, bookingOn, hours, params] = await Promise.all([
    getGallery(),
    getOnlineBookingSettings()
      .then((s) => s.enabled)
      .catch(() => false),
    getStoreHours(),
    searchParams,
  ]);
  const requested = typeof params.filter === 'string' ? params.filter : '';
  // Unknown, hidden or empty filters show All (no error).
  const initialFilter = gallery.categories.some((c) => c.slug === requested) ? requested : 'all';
  const cta = bookCta(bookingOn);

  // Only gallery photos go to the browser (not the hero carousel's).
  const photos = Object.fromEntries(
    gallery.allPhotoIds.flatMap((id) => (gallery.photos[id] ? [[id, gallery.photos[id]]] : [])),
  );

  return (
    <SiteShell
      page="gallery"
      cta={cta}
      hoursShort={fmtHours(hours.openTime, hours.closeTime, true)}
    >
      <section className="wrap gallery-hero">
        <span className="eyebrow">The Gallery</span>
        <h1>Every session looks different. That's the point.</h1>
        <p className="lead">
          Solo portraits, couples being silly, friend groups mid-laugh, whole families squeezed into
          one frame — filter by occasion to see the range.
        </p>
      </section>

      <section className="wrap">
        <GalleryGrid
          gallery={{
            source: gallery.source,
            categories: gallery.categories,
            allPhotoIds: gallery.allPhotoIds,
            photos,
          }}
          initialFilter={initialFilter}
        />
        <p className="gallery-note small">Every photo here is from a real session at The Studio.</p>
      </section>

      <section className="tone-dark section--tight">
        <div className="wrap gallery-closing">
          <h2>Ready to see yourself in the frame?</h2>
          <p className="lead">
            Bring your people, pick your backdrop, and take the shots yourself.
          </p>
          <div className="hero__actions">
            <CtaLink cta={cta} className="btn btn-primary" />
          </div>
        </div>
      </section>
    </SiteShell>
  );
}
