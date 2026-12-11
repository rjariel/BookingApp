import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { parseImageWidth, toWebp } from './image';

describe('gallery image pipeline', () => {
  it('applies EXIF rotation and strips EXIF/GPS', async () => {
    // Stored landscape 300×200 with orientation 6 (rotate 90°) and GPS tags.
    const source = await sharp({
      create: { width: 300, height: 200, channels: 3, background: '#888' },
    })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .withExifMerge({ IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '14/1 19/1 0/1' } })
      .toBuffer();
    const before = await sharp(source).metadata();
    expect(before.orientation).toBe(6);
    expect(before.exif).toBeDefined();

    const out = await sharp(await toWebp(source, 480)).metadata();
    expect(out.format).toBe('webp');
    expect(out.width).toBeLessThan(out.height ?? 0);
    expect(out.exif).toBeUndefined();
    expect(out.orientation).toBeUndefined();
  });

  it('only allows the three widths', () => {
    expect(parseImageWidth(null)).toBe(960);
    expect(parseImageWidth('480')).toBe(480);
    expect(parseImageWidth('123')).toBeNull();
  });
});
