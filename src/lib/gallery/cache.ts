import { buildGallery, type GalleryLogger } from './build';
import { bundledGallery } from './bundled';
import type { DriveListing, GalleryData } from './types';

export const REFRESH_INTERVAL_MS = 10 * 60 * 1000;
/** After a failed refresh, wait this long before asking Drive again. */
export const RETRY_AFTER_FAILURE_MS = 60 * 1000;

type Options = {
  fetchListing: () => Promise<DriveListing>;
  ttlMs?: number;
  now?: () => number;
  log?: GalleryLogger & Pick<Console, 'error'>;
};

/**
 * Last-known-good gallery cache. Only a successful listing replaces the list
 * in use (a successful empty one switches to the bundled set); a failed refresh
 * keeps serving the previous list, marked `stale`. With no list yet, a failure
 * serves the bundled set. Expired lists are served while a refresh runs.
 */
export function createGalleryCache({
  fetchListing,
  ttlMs = REFRESH_INTERVAL_MS,
  now = Date.now,
  log = console,
}: Options) {
  let good: { data: GalleryData; at: number } | null = null;
  let failedSinceGood = false;
  let nextAttemptAt = 0;
  let inflight: Promise<void> | null = null;

  const refresh = (): Promise<void> => {
    if (inflight) return inflight;
    const started = now();
    inflight = (async () => {
      try {
        const listing = await fetchListing();
        const data = buildGallery(listing, new Date(now()), log);
        good = { data, at: now() };
        failedSinceGood = false;
        log.info('[gallery] refreshed', {
          categories: data.categories.length,
          photos: data.allPhotoIds.length,
          featured: data.featuredPhotoIds.length,
          serving: data.source,
          durationMs: now() - started,
        });
      } catch (err) {
        failedSinceGood = true;
        nextAttemptAt = now() + RETRY_AFTER_FAILURE_MS;
        const e = err as { message?: string; httpStatus?: number; name?: string };
        log.error('[gallery] refresh_failed', {
          reason: e?.name === 'TimeoutError' ? 'timeout' : (e?.message ?? 'unknown'),
          httpStatus: e?.httpStatus,
          durationMs: now() - started,
          serving: good ? 'stale' : 'bundled',
        });
      } finally {
        inflight = null;
      }
    })();
    return inflight;
  };

  const current = (): GalleryData => {
    if (!good) return bundledGallery(new Date(now()));
    if (failedSinceGood && good.data.source === 'drive') return { ...good.data, source: 'stale' };
    return good.data;
  };

  return {
    async get(): Promise<GalleryData> {
      if (!good) {
        if (now() >= nextAttemptAt) await refresh();
        return current();
      }
      if (now() - good.at >= ttlMs && now() >= nextAttemptAt) void refresh();
      return current();
    },
    /** Resolves when a running refresh (if any) finishes. For tests. */
    settled: () => inflight ?? Promise.resolve(),
  };
}
