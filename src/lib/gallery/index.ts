import 'server-only';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { headers } from 'next/headers';
import { buildGallery } from './build';
import { bundledGallery } from './bundled';
import { createGalleryCache } from './cache';
import { driveCredentials, gallerySource } from './config';
import { DriveError, fetchDriveFile, fetchDriveListing } from './drive';
import type { DriveListing, GalleryData } from './types';

export type { GalleryData, GalleryPhoto } from './types';

/**
 * Test-only: in fixture mode (never allowed in production, see config.ts) the
 * Drive HTTP layer is replaced by recorded listings in e2e/fixtures/gallery/,
 * picked per request with the `x-gallery-fixture` header. Everything else
 * (buildGallery, the image pipeline) is the real code.
 */
const FIXTURE_HEADER = 'x-gallery-fixture';

async function fixtureDir(): Promise<string> {
  const raw = (await headers()).get(FIXTURE_HEADER) ?? '';
  const scenario = /^[a-z0-9-]{1,40}$/.test(raw) ? raw : 'empty';
  return path.join(
    /* turbopackIgnore: true */ process.cwd(),
    'e2e',
    'fixtures',
    'gallery',
    scenario,
  );
}

async function readFixtureListing(dir: string): Promise<DriveListing> {
  const parsed = JSON.parse(await readFile(path.join(dir, 'listing.json'), 'utf8')) as
    | DriveListing
    | { error: { httpStatus: number } };
  if ('error' in parsed) throw new DriveError('fixture error', parsed.error.httpStatus);
  return parsed;
}

let driveCache: ReturnType<typeof createGalleryCache> | null = null;

/** The gallery to render right now. Never throws: falls back to the bundled photos. */
export async function getGallery(): Promise<GalleryData> {
  const source = gallerySource();
  if (source === 'bundled') return bundledGallery();

  if (source === 'fixture') {
    try {
      return buildGallery(await readFixtureListing(await fixtureDir()));
    } catch (err) {
      console.error('[gallery] refresh_failed', {
        reason: (err as Error).message,
        httpStatus: (err as DriveError).httpStatus,
        serving: 'bundled',
      });
      return bundledGallery();
    }
  }

  const creds = driveCredentials();
  if (!creds) return bundledGallery();
  driveCache ??= createGalleryCache({ fetchListing: () => fetchDriveListing(creds) });
  return driveCache.get();
}

/** Source bytes of a Drive photo. The caller must check the id is in the gallery first. */
export async function getGalleryImageSource(fileId: string): Promise<Buffer> {
  if (gallerySource() === 'fixture') {
    return readFile(path.join(await fixtureDir(), `${fileId}.jpg`));
  }
  const creds = driveCredentials();
  if (!creds) throw new DriveError('drive not configured', 404);
  return fetchDriveFile(creds, fileId);
}
