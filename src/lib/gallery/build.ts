import { bundledGallery, bundledHeroPhotos, KNOWN_CATEGORIES } from './bundled';
import type { DriveFile, DriveListing, GalleryData, GalleryPhoto } from './types';

/**
 * Turns one Drive listing into the gallery the site renders. Pure: no I/O
 * except log lines. Rules are in the design handoff §18.2–§18.4.
 */

export const LIMITS = {
  perCategory: 60,
  total: 240,
  featured: 16,
  featuredMin: 6,
  maxBytes: 25 * 1024 * 1024,
  maxPixels: 50_000_000,
  maxLabel: 24,
  maxAlt: 200,
  manyCategories: 12,
} as const;

const USABLE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const ORDER_PREFIX = /^(\d+)[\s._-]+/;

export type GalleryLogger = Pick<Console, 'warn' | 'info'>;

export type SkipReason = 'heic' | 'unsupported_type' | 'too_large' | 'no_dimensions';

/** Why a file can't be shown, or null when it's usable. */
export function skipReason(file: DriveFile): SkipReason | null {
  const mime = file.mimeType.toLowerCase();
  if (mime === 'image/heic' || mime === 'image/heif' || /\.hei[cf]$/i.test(file.name)) {
    return 'heic';
  }
  if (!USABLE_TYPES.has(mime)) return 'unsupported_type';
  if (Number(file.size ?? 0) > LIMITS.maxBytes) return 'too_large';
  const w = file.imageMediaMetadata?.width;
  const h = file.imageMediaMetadata?.height;
  if (!w || !h) return 'no_dimensions';
  if (w * h > LIMITS.maxPixels) return 'too_large';
  return null;
}

/** Folder name → filter label: order prefix removed, whitespace collapsed, ≤24 chars. */
export function folderLabel(name: string): string {
  return name
    .trim()
    .replace(ORDER_PREFIX, '')
    .replace(/\s+/g, ' ')
    .slice(0, LIMITS.maxLabel)
    .trim();
}

/** Label → URL slug: lowercase, accents removed, non-alphanumeric runs → "-". */
export function slugify(label: string): string {
  return label
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Leading order number of a file or folder name ("01-x.jpg" → 1), or null. */
function pinNumber(name: string): number | null {
  const m = name.trim().match(ORDER_PREFIX);
  return m?.[1] ? Number(m[1]) : null;
}

/** Caption → alt text: plain text, no control chars, collapsed, ≤200 chars on a word boundary. */
export function cleanCaption(description: string | undefined): string {
  let text = (description ?? '')
    .replace(/<[^>]*>/g, ' ')
    // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping control characters is the point
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length > LIMITS.maxAlt) {
    const cut = text.slice(0, LIMITS.maxAlt + 1);
    const lastSpace = cut.lastIndexOf(' ');
    text = (lastSpace > 0 ? cut.slice(0, lastSpace) : cut.slice(0, LIMITS.maxAlt)).trim();
  }
  return text;
}

const byNewest = (a: DriveFile, b: DriveFile) =>
  b.createdTime.localeCompare(a.createdTime) || a.id.localeCompare(b.id);

/** Within a folder: pinned names by number, then newest upload first, ties by id. */
export function sortFolderFiles(files: DriveFile[]): DriveFile[] {
  return [...files].sort((a, b) => {
    const pa = pinNumber(a.name);
    const pb = pinNumber(b.name);
    if (pa !== null && pb !== null && pa !== pb) return pa - pb;
    if (pa !== null && pb === null) return -1;
    if (pa === null && pb !== null) return 1;
    return byNewest(a, b);
  });
}

function displaySize(file: DriveFile) {
  const w = file.imageMediaMetadata?.width ?? 0;
  const h = file.imageMediaMetadata?.height ?? 0;
  const rot = file.imageMediaMetadata?.rotation ?? 0;
  const [width, height] = rot === 1 || rot === 3 ? [h, w] : [w, h];
  const orientation: GalleryPhoto['orientation'] =
    height > width * 1.05 ? 'portrait' : width > height * 1.05 ? 'landscape' : 'square';
  return { width, height, orientation };
}

function knownRank(label: string): number {
  const i = KNOWN_CATEGORIES.findIndex((k) => k.toLowerCase() === label.toLowerCase());
  return i === -1 ? Number.POSITIVE_INFINITY : i;
}

type Folder = { label: string; slug: string; pin: number | null; files: DriveFile[] };

export function buildGallery(
  listing: DriveListing,
  now: Date = new Date(),
  log: GalleryLogger = console,
): GalleryData {
  const usable = (folderLabelText: string, files: DriveFile[]) =>
    files.filter((f) => {
      const reason = skipReason(f);
      if (reason) log.warn('[gallery] skipped', { fileId: f.id, folder: folderLabelText, reason });
      return !reason;
    });

  // ── Folders → categories ────────────────────────────────────────────
  let featuredFiles: DriveFile[] = [];
  const folders: Folder[] = [];
  for (const folder of listing.folders) {
    const name = folder.name.trim();
    if (name.startsWith('_')) continue;
    if (name.toLowerCase() === 'featured') {
      featuredFiles = sortFolderFiles(usable('Featured', folder.files));
      continue;
    }
    const label = folderLabel(name);
    if (!label) continue;
    let files = sortFolderFiles(usable(label, folder.files));
    if (files.length === 0) continue;
    if (files.length > LIMITS.perCategory) {
      log.warn('[gallery] category_truncated', {
        folder: label,
        photos: files.length,
        kept: LIMITS.perCategory,
      });
      files = files.slice(0, LIMITS.perCategory);
    }
    folders.push({ label, slug: '', pin: pinNumber(name), files });
  }

  folders.sort((a, b) => {
    if (a.pin !== null && b.pin !== null) return a.pin - b.pin || a.label.localeCompare(b.label);
    if (a.pin !== null) return -1;
    if (b.pin !== null) return 1;
    const ka = knownRank(a.label);
    const kb = knownRank(b.label);
    if (ka !== kb) return ka - kb;
    return a.label.localeCompare(b.label);
  });

  // Slugs after ordering, so a collision gives the later folder the "-2".
  const usedSlugs = new Set<string>();
  for (const f of folders) {
    const base = slugify(f.label) || 'photos';
    let slug = base;
    for (let n = 2; usedSlugs.has(slug); n++) slug = `${base}-${n}`;
    usedSlugs.add(slug);
    f.slug = slug;
  }

  if (folders.length > LIMITS.manyCategories) {
    log.warn('[gallery] many_categories', { categories: folders.length });
  }

  // ── Photos, de-duplicated by checksum ───────────────────────────────
  const photos: Record<string, GalleryPhoto> = {};
  const created: Record<string, string> = {};
  const idByKey = new Map<string, string>();
  const toPhoto = (file: DriveFile, category: Folder | null): string => {
    const key = file.md5Checksum || file.id;
    const existing = idByKey.get(key);
    if (existing) {
      const p = photos[existing];
      if (p && category && !p.categories.includes(category.slug)) p.categories.push(category.slug);
      return existing;
    }
    const caption = cleanCaption(file.description);
    const photo: GalleryPhoto = {
      id: file.id,
      src: `/gallery-image/${file.id}?v=${Date.parse(file.modifiedTime) || 0}`,
      ...displaySize(file),
      alt:
        caption ||
        (category
          ? `${category.label} session photo taken at The Studio`
          : 'Photo taken at The Studio'),
      categories: category ? [category.slug] : [],
    };
    photos[file.id] = photo;
    created[file.id] = file.createdTime;
    idByKey.set(key, file.id);
    return file.id;
  };

  const categoryIds = folders.map((f) => ({
    slug: f.slug,
    label: f.label,
    photoIds: [...new Set(f.files.map((file) => toPhoto(file, f)))],
  }));

  let allPhotoIds = Object.keys(photos).sort(
    (a, b) => (created[b] ?? '').localeCompare(created[a] ?? '') || a.localeCompare(b),
  );

  // Nothing usable in any category: the whole gallery is the bundled set.
  if (allPhotoIds.length === 0) {
    const bundled = bundledGallery(now);
    const featured = featuredFiles.slice(0, LIMITS.featured);
    if (featured.length >= LIMITS.featuredMin) {
      bundled.featuredPhotoIds = featured.map((f) => toPhoto(f, null));
      for (const id of bundled.featuredPhotoIds) {
        const p = photos[id];
        if (p) bundled.photos[id] = p;
      }
    }
    return bundled;
  }

  if (allPhotoIds.length > LIMITS.total) {
    const dropped = new Set(allPhotoIds.slice(LIMITS.total));
    log.warn('[gallery] total_truncated', { photos: allPhotoIds.length, kept: LIMITS.total });
    allPhotoIds = allPhotoIds.slice(0, LIMITS.total);
    for (const id of dropped) delete photos[id];
    for (const c of categoryIds) c.photoIds = c.photoIds.filter((id) => !dropped.has(id));
  }
  const categories = categoryIds.filter((c) => c.photoIds.length > 0);

  // ── Hero carousel: Featured → newest gallery photos → bundled ───────
  let featuredPhotoIds: string[];
  const featured = featuredFiles.slice(0, LIMITS.featured);
  if (featured.length >= LIMITS.featuredMin) {
    featuredPhotoIds = featured.map((f) => toPhoto(f, null));
  } else if (allPhotoIds.length >= LIMITS.featuredMin) {
    featuredPhotoIds = allPhotoIds.slice(0, LIMITS.featured);
  } else {
    const hero = bundledHeroPhotos();
    for (const p of hero) photos[p.id] = p;
    featuredPhotoIds = hero.map((p) => p.id);
  }

  return {
    source: 'drive',
    refreshedAt: now.toISOString(),
    categories,
    allPhotoIds,
    featuredPhotoIds,
    photos,
  };
}
