'use client';

import { useMemo, useState } from 'react';
import type { GalleryData } from '@/lib/gallery/types';
import Photo from '../_components/Photo';

const SIZES = '(min-width: 1000px) 25vw, (min-width: 640px) 33vw, 50vw';

type Props = {
  gallery: Pick<GalleryData, 'source' | 'categories' | 'allPhotoIds' | 'photos'>;
  /** Filter slug from ?filter=, already checked against the categories ("all" otherwise). */
  initialFilter: string;
};

/**
 * Filter chips + photo grid. Every photo stays in the DOM; the active filter's
 * photos come first in that filter's order and the rest are hidden.
 */
export default function GalleryGrid({ gallery, initialFilter }: Props) {
  const [filter, setFilter] = useState(initialFilter);
  const chips = [{ slug: 'all', label: 'All' }, ...gallery.categories];

  const order = useMemo(() => {
    const active =
      filter === 'all'
        ? gallery.allPhotoIds
        : (gallery.categories.find((c) => c.slug === filter)?.photoIds ?? gallery.allPhotoIds);
    const shown = new Set(active);
    return [
      ...active.map((id) => ({ id, hidden: false })),
      ...gallery.allPhotoIds.filter((id) => !shown.has(id)).map((id) => ({ id, hidden: true })),
    ];
  }, [filter, gallery]);
  const count = order.filter((o) => !o.hidden).length;

  const choose = (slug: string) => {
    setFilter(slug);
    const url = new URL(window.location.href);
    if (slug === 'all') url.searchParams.delete('filter');
    else url.searchParams.set('filter', slug);
    window.history.replaceState(null, '', url);
  };

  return (
    <>
      {/* biome-ignore lint/a11y/useSemanticElements: a chip row, not a form; role=group per the design handoff */}
      <div className="gallery-filters" role="group" aria-label="Filter gallery by occasion">
        {chips.map((c) => (
          <button
            key={c.slug}
            type="button"
            data-filter={c.slug}
            className={c.slug === filter ? 'is-active' : undefined}
            aria-pressed={c.slug === filter}
            onClick={() => choose(c.slug)}
          >
            {c.label}
          </button>
        ))}
      </div>
      <p className="sr-only" aria-live="polite">
        Showing {count} {count === 1 ? 'photo' : 'photos'}
      </p>

      <div className="gallery-grid" data-gallery-source={gallery.source}>
        {order.map(({ id, hidden }) => {
          const p = gallery.photos[id];
          if (!p) return null;
          const label =
            gallery.categories.find((c) => c.slug === (filter !== 'all' ? filter : p.categories[0]))
              ?.label ?? '';
          const classes = ['frame', p.orientation === 'landscape' ? 'frame--landscape' : '']
            .concat(hidden ? 'is-hidden' : '')
            .filter(Boolean)
            .join(' ');
          return (
            <div
              key={id}
              className={classes}
              data-photo-id={id}
              data-categories={p.categories.join(' ')}
            >
              <Photo photo={p} sizes={p.orientation === 'landscape' ? '50vw' : SIZES} />
              {label && <span className="frame__tag">{label}</span>}
            </div>
          );
        })}
      </div>
    </>
  );
}
