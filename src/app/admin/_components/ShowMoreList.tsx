'use client';

import { Children, type ReactNode, useId, useState } from 'react';

/**
 * A bordered list that shows the first `previewCount` rows, with a
 * "Show more" / "Show less" toggle when there are more. Rows are rendered on
 * the server and passed in as children.
 */
export default function ShowMoreList({
  children,
  previewCount = 5,
  noun = 'booking',
}: {
  children: ReactNode;
  previewCount?: number;
  noun?: string;
}) {
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  const rows = Children.toArray(children);
  const hiddenCount = Math.max(0, rows.length - previewCount);
  const shown = expanded ? rows : rows.slice(0, previewCount);

  return (
    <div className="divide-y divide-zinc-100 rounded-lg border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-700">
      <div id={id} className="divide-y divide-zinc-100 dark:divide-zinc-800">
        {shown}
      </div>
      {hiddenCount > 0 && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          aria-controls={id}
          className="block w-full px-4 py-2.5 text-center text-xs font-medium text-blue-600 transition-colors hover:bg-zinc-50 hover:text-blue-700 dark:text-blue-400 dark:hover:bg-zinc-800/50 dark:hover:text-blue-300"
        >
          {expanded
            ? 'Show less'
            : `Show ${hiddenCount} more ${noun}${hiddenCount === 1 ? '' : 's'}`}
        </button>
      )}
    </div>
  );
}
