import { describe, expect, it, vi } from 'vitest';
import fullListing from './__fixtures__/listing-full.json';
import { buildGallery, cleanCaption, folderLabel, LIMITS, skipReason, slugify } from './build';
import type { DriveFile, DriveListing } from './types';

const quiet = { warn: vi.fn(), info: vi.fn() };
const NOW = new Date('2026-12-11T00:00:00Z');

let seq = 0;
function photo(over: Partial<DriveFile> = {}): DriveFile {
  seq++;
  return {
    id: `id-${seq}`,
    name: `photo-${seq}.jpg`,
    mimeType: 'image/jpeg',
    createdTime: new Date(Date.UTC(2026, 10, 1, 0, seq)).toISOString(),
    modifiedTime: '2026-11-20T00:00:00.000Z',
    md5Checksum: `md5-${seq}`,
    size: '1000',
    imageMediaMetadata: { width: 400, height: 500 },
    ...over,
  };
}
const folder = (name: string, files: DriveFile[]) => ({ id: `folder-${name}`, name, files });
const build = (listing: DriveListing) => buildGallery(listing, NOW, quiet);

describe('folder labels and slugs', () => {
  it('strips order prefixes, collapses whitespace and caps at 24 chars', () => {
    expect(folderLabel('  02   Couples ')).toBe('Couples');
    expect(folderLabel('10_Prom   Night')).toBe('Prom Night');
    expect(folderLabel('A very long folder name that goes on')).toBe('A very long folder name');
  });
  it('slugifies with accents removed', () => {
    expect(slugify('Prom Night')).toBe('prom-night');
    expect(slugify('Año Nuevo!')).toBe('ano-nuevo');
  });
});

describe('buildGallery: the recorded "full" listing', () => {
  const g = build(fullListing as DriveListing);

  it('derives filters from folders in the right order', () => {
    expect(g.source).toBe('drive');
    expect(g.categories.map((c) => c.label)).toEqual(['Couples', 'Solo', 'Family', 'Prom Night']);
    expect(g.categories.map((c) => c.slug)).toEqual(['couples', 'solo', 'family', 'prom-night']);
  });

  it('pins numbered files first, then newest first', () => {
    const couples = g.categories.find((c) => c.slug === 'couples');
    expect(couples?.photoIds).toEqual(['fx-couples-first', 'fx-dup-a', 'fx-couples-desc']);
  });

  it('de-duplicates by checksum and keeps both categories', () => {
    expect(g.allPhotoIds.filter((id) => id.startsWith('fx-dup'))).toEqual(['fx-dup-a']);
    expect(g.photos['fx-dup-a']?.categories).toEqual(['couples', 'family']);
    expect(g.categories.find((c) => c.slug === 'family')?.photoIds).toContain('fx-dup-a');
  });

  it('orders All newest first, without pins', () => {
    const times = g.allPhotoIds.map(
      (id) =>
        (fullListing as DriveListing).folders.flatMap((f) => f.files).find((f) => f.id === id)
          ?.createdTime ?? '',
    );
    expect([...times].sort().reverse()).toEqual(times);
    expect(g.allPhotoIds).not.toContain('fx-draft');
    expect(g.allPhotoIds).not.toContain('fx-heic');
  });

  it('uses the caption as alt text, otherwise a generic one, never the filename', () => {
    expect(g.photos['fx-couples-desc']?.alt).toBe(
      'Two friends laughing in graduation gowns against the gray backdrop',
    );
    expect(g.photos['fx-secret']?.alt).toBe('Solo session photo taken at The Studio');
    expect(JSON.stringify(g)).not.toMatch(/IMG_9999|SECRET-NAME|\.jpg"/);
  });

  it('marks landscape photos and builds image URLs from ids', () => {
    expect(g.photos['fx-family-wide']?.orientation).toBe('landscape');
    expect(g.photos['fx-family-wide']?.src).toMatch(/^\/gallery-image\/fx-family-wide\?v=\d+$/);
  });

  it('uses the 8 Featured photos for the hero, not in All', () => {
    expect(g.featuredPhotoIds).toHaveLength(8);
    expect(g.featuredPhotoIds.every((id) => id.startsWith('fx-feat-'))).toBe(true);
    expect(g.allPhotoIds.some((id) => id.startsWith('fx-feat-'))).toBe(false);
  });
});

describe('buildGallery rules', () => {
  it('skips HEIC, unsupported, oversize and dimensionless files', () => {
    expect(skipReason(photo({ mimeType: 'image/heic' }))).toBe('heic');
    expect(skipReason(photo({ name: 'x.HEIC', mimeType: 'image/jpeg' }))).toBe('heic');
    expect(skipReason(photo({ mimeType: 'image/gif' }))).toBe('unsupported_type');
    expect(skipReason(photo({ size: String(LIMITS.maxBytes + 1) }))).toBe('too_large');
    expect(skipReason(photo({ imageMediaMetadata: { width: 10000, height: 6000 } }))).toBe(
      'too_large',
    );
    expect(skipReason(photo({ imageMediaMetadata: {} }))).toBe('no_dimensions');
    expect(skipReason(photo())).toBeNull();
  });

  it('swaps width and height for 90°/270° rotation', () => {
    const p = photo({ imageMediaMetadata: { width: 600, height: 400, rotation: 1 } });
    const g = build({ folders: [folder('Solo', [p])] });
    expect(g.photos[p.id]).toMatchObject({ width: 400, height: 600, orientation: 'portrait' });
  });

  it('orders unknown folders after the known set, numbered ones first, and fixes collisions', () => {
    const g = build({
      folders: [
        folder('Zebra', [photo()]),
        folder('Casual', [photo()]),
        folder('Solo', [photo()]),
        folder('5 Zebra', [photo()]),
        folder('Apple', [photo()]),
        folder('Featured', [photo()]),
        folder('Empty', []),
      ],
    });
    expect(g.categories.map((c) => `${c.label}:${c.slug}`)).toEqual([
      'Zebra:zebra',
      'Solo:solo',
      'Casual:casual',
      'Apple:apple',
      'Zebra:zebra-2',
    ]);
  });

  it('truncates long captions on a word boundary and strips markup', () => {
    expect(cleanCaption('<b>Hi</b>\u0007  there')).toBe('Hi there');
    const long = cleanCaption('word '.repeat(80));
    expect(long.length).toBeLessThanOrEqual(LIMITS.maxAlt);
    expect(long.endsWith('word')).toBe(true);
  });

  it('caps each category at 60 and the whole gallery at 240', () => {
    const big = Array.from({ length: 70 }, () => photo());
    const g = build({ folders: [folder('Solo', big)] });
    expect(g.categories[0]?.photoIds).toHaveLength(60);
    const many = Array.from({ length: 5 }, (_, i) =>
      folder(
        `F${i}`,
        Array.from({ length: 55 }, () => photo()),
      ),
    );
    expect(build({ folders: many }).allPhotoIds).toHaveLength(240);
  });

  it('falls back: Featured < 6 → newest gallery photos → bundled set', () => {
    const ten = Array.from({ length: 10 }, () => photo());
    const g1 = build({ folders: [folder('Featured', [photo()]), folder('Solo', ten)] });
    expect(g1.featuredPhotoIds).toEqual(g1.allPhotoIds.slice(0, 10));
    const g2 = build({ folders: [folder('Solo', [photo(), photo()])] });
    expect(g2.featuredPhotoIds.every((id) => id.startsWith('bundled:'))).toBe(true);
    expect(g2.featuredPhotoIds.every((id) => g2.photos[id])).toBe(true);
  });

  it('switches to the bundled gallery when no category has a usable photo', () => {
    const g = build({
      folders: [folder('Solo', []), folder('Birthday', [photo({ mimeType: 'image/heic' })])],
    });
    expect(g.source).toBe('bundled');
    expect(g.allPhotoIds).toHaveLength(16);
    expect(g.categories.map((c) => c.label)).toEqual([
      'Solo',
      'Couples',
      'Friends',
      'Family',
      'Birthday',
      'Graduation',
      'Anniversary',
      'Casual',
    ]);
  });
});
