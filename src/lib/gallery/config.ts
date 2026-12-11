/**
 * Where gallery photos come from:
 * - `drive` (default): the shared Google Drive folder, when the service
 *   account env vars are set; otherwise the bundled photos.
 * - `fixture`: recorded listings under `e2e/fixtures/gallery/` (tests only).
 * - `bundled`: always the photos shipped with the app.
 */
export type GallerySource = 'drive' | 'fixture' | 'bundled';

type Env = Record<string, string | undefined>;

/** Reads GALLERY_SOURCE. Throws if fixture mode is set on a production deployment. */
export function gallerySource(env: Env = process.env): GallerySource {
  const raw = (env.GALLERY_SOURCE ?? '').trim().toLowerCase();
  const source: GallerySource = raw === 'fixture' || raw === 'bundled' ? raw : 'drive';
  if (source === 'fixture' && env.VERCEL_ENV === 'production') {
    throw new Error('GALLERY_SOURCE=fixture is for tests and must not be used in production.');
  }
  return source;
}

export type DriveCredentials = { folderId: string; clientEmail: string; privateKey: string };

/** The service-account settings, or null when any is missing (bundled fallback). */
export function driveCredentials(env: Env = process.env): DriveCredentials | null {
  const folderId = env.GOOGLE_DRIVE_GALLERY_FOLDER_ID?.trim();
  const clientEmail = env.GOOGLE_SERVICE_ACCOUNT_EMAIL?.trim();
  // Vercel stores the key on one line with literal "\n" sequences.
  const privateKey = env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY?.replace(/\\n/g, '\n').trim();
  if (!folderId || !clientEmail || !privateKey) return null;
  return { folderId, clientEmail, privateKey };
}
