import { describe, expect, it, vi } from 'vitest';
import { createGalleryCache } from './cache';
import { DriveError } from './drive';
import type { DriveListing } from './types';

vi.mock('server-only', () => ({}));

const log = { warn: vi.fn(), info: vi.fn(), error: vi.fn() };
const listing: DriveListing = {
  folders: [
    {
      id: 'f',
      name: 'Solo',
      files: [
        {
          id: 'a',
          name: 'a.jpg',
          mimeType: 'image/jpeg',
          createdTime: '2026-11-01T00:00:00Z',
          modifiedTime: '2026-11-01T00:00:00Z',
          imageMediaMetadata: { width: 4, height: 5 },
        },
      ],
    },
  ],
};

function setup(results: Array<DriveListing | Error>) {
  let t = 0;
  const fetchListing = vi.fn(async () => {
    const r = results.shift();
    if (!r || r instanceof Error) throw r ?? new Error('no more');
    return r;
  });
  const cache = createGalleryCache({ fetchListing, ttlMs: 1000, now: () => t, log });
  return { cache, fetchListing, tick: (ms: number) => (t += ms) };
}

describe('gallery cache (last known good)', () => {
  it('keeps serving the first list after a failed refresh', async () => {
    const { cache, tick } = setup([listing, new DriveError('forbidden', 403)]);
    expect((await cache.get()).allPhotoIds).toEqual(['a']);
    tick(2000);
    await cache.get();
    await cache.settled();
    const after = await cache.get();
    expect(after.allPhotoIds).toEqual(['a']);
    expect(after.source).toBe('stale');
  });

  it('switches to the bundled set after a successful empty listing', async () => {
    const { cache, tick } = setup([listing, { folders: [] }]);
    await cache.get();
    tick(2000);
    await cache.get();
    await cache.settled();
    expect((await cache.get()).source).toBe('bundled');
  });

  it('serves the bundled set when the very first refresh fails (403 on the root)', async () => {
    const { cache } = setup([new DriveError('root folder unavailable', 403)]);
    const g = await cache.get();
    expect(g.source).toBe('bundled');
    expect(log.error).toHaveBeenCalledWith(
      '[gallery] refresh_failed',
      expect.objectContaining({ httpStatus: 403, serving: 'bundled' }),
    );
  });

  it('calls Drive at most once per interval', async () => {
    const { cache, fetchListing, tick } = setup([listing, listing]);
    await cache.get();
    tick(500);
    await cache.get();
    expect(fetchListing).toHaveBeenCalledTimes(1);
  });
});
