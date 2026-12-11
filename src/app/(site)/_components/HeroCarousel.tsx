'use client';

import { useState } from 'react';
import type { GalleryPhoto } from '@/lib/gallery/types';
import { PauseIcon, PlayIcon } from './icons';
import Photo from './Photo';

const SIZES = '(min-width: 900px) 22vw, 45vw';

/**
 * Two columns of photos scrolling forever (up / down). Each track holds its
 * list twice and translates 50%, so it loops without measuring. Duration
 * scales with the photo count so the approved speed holds (8 → 58s, 7 → ~50s).
 */
export default function HeroCarousel({ photos }: { photos: GalleryPhoto[] }) {
  const [paused, setPaused] = useState(false);
  const columns = [
    { dir: 'up', list: photos.filter((_, i) => i % 2 === 0), secPerPhoto: 7.25 },
    { dir: 'down', list: photos.filter((_, i) => i % 2 === 1), secPerPhoto: 7.1 },
  ];

  return (
    <div className="hero__pane hero__pane--carousel tone-dark">
      <div className={`hero__carousel${paused ? ' is-paused' : ''}`} aria-hidden="true">
        {columns.map((col) => (
          <div key={col.dir} className={`hero__col hero__col--${col.dir}`}>
            <div
              className="hero__col-track"
              style={{ animationDuration: `${(col.list.length * col.secPerPhoto).toFixed(2)}s` }}
            >
              {[0, 1].flatMap((copy) =>
                col.list.map((p, i) => (
                  <div key={`${copy}-${p.id}`} className="frame frame--r-portrait hero__thumb">
                    <Photo photo={p} alt="" sizes={SIZES} eager={copy === 0 && i === 0} />
                  </div>
                )),
              )}
            </div>
          </div>
        ))}
      </div>
      <span className="frame__tag hero__carousel-tag">
        Real Studio photos · Couples, families, friends &amp; more
      </span>
      <button
        type="button"
        className="hero__carousel-toggle"
        aria-pressed={paused}
        aria-label={paused ? 'Play photo scroll' : 'Pause photo scroll'}
        onClick={() => setPaused((v) => !v)}
      >
        <PauseIcon />
        <PlayIcon />
      </button>
    </div>
  );
}
