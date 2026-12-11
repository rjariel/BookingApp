'use client';

import Image from 'next/image';
import { useEffect, useRef } from 'react';
import { photoObjectPosition } from '@/lib/gallery/bundled';
import type { GalleryPhoto } from '@/lib/gallery/types';

type Props = {
  photo: GalleryPhoto;
  sizes: string;
  /** Empty for decorative copies (hero carousel). Defaults to the photo's alt. */
  alt?: string;
  eager?: boolean;
};

const DRIVE_WIDTHS = [480, 960, 1600];

/**
 * A photo inside a `.frame`. Bundled photos go through next/image; Drive photos
 * already come resized from /gallery-image (so the optimizer isn't run twice)
 * and hide themselves if they fail, leaving the frame's grey fill.
 */
export default function Photo({ photo, sizes, alt = photo.alt, eager = false }: Props) {
  const ref = useRef<HTMLImageElement>(null);
  const objectPosition = photoObjectPosition(photo);

  // An image that failed before hydration never fires onError for React.
  useEffect(() => {
    const img = ref.current;
    if (img?.complete && img.naturalWidth === 0) img.classList.add('is-broken');
  }, []);

  if (photo.id.startsWith('bundled:')) {
    return (
      <Image
        src={photo.src}
        alt={alt}
        fill
        sizes={sizes}
        style={{ objectFit: 'cover', objectPosition }}
        loading={eager ? 'eager' : 'lazy'}
        fetchPriority={eager ? 'high' : undefined}
      />
    );
  }

  const base = photo.src.replace(/\?.*$/, '');
  const v = photo.src.match(/[?&]v=(\d+)/)?.[1] ?? '0';
  const srcSet = DRIVE_WIDTHS.map((w) => `${base}?w=${w}&v=${v} ${w}w`).join(', ');
  return (
    // biome-ignore lint/performance/noImgElement: /gallery-image already serves resized WebP; next/image would resize twice
    <img
      ref={ref}
      src={`${base}?w=960&v=${v}`}
      srcSet={srcSet}
      sizes={sizes}
      alt={alt}
      width={photo.width}
      height={photo.height}
      loading={eager ? 'eager' : 'lazy'}
      fetchPriority={eager ? 'high' : undefined}
      decoding="async"
      style={{ objectPosition }}
      onError={(e) => e.currentTarget.classList.add('is-broken')}
    />
  );
}
