import sharp from 'sharp';
import { LIMITS } from './build';

export const IMAGE_WIDTHS = [480, 960, 1600] as const;
export type ImageWidth = (typeof IMAGE_WIDTHS)[number];

/** `?w=` → an allowed width (default 960), or null for anything else. */
export function parseImageWidth(raw: string | null): ImageWidth | null {
  if (raw === null || raw === '') return 960;
  const n = Number(raw);
  return (IMAGE_WIDTHS as readonly number[]).includes(n) ? (n as ImageWidth) : null;
}

/**
 * Source photo → WebP for the website. Applies the EXIF rotation, fits inside
 * w×w without enlarging, and drops all metadata (phone GPS and EXIF), which is
 * sharp's default as long as `.withMetadata()` isn't called.
 */
export async function toWebp(input: Buffer, width: ImageWidth): Promise<Buffer> {
  return sharp(input, { limitInputPixels: LIMITS.maxPixels })
    .rotate()
    .resize({ width, height: width, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 80 })
    .toBuffer();
}
