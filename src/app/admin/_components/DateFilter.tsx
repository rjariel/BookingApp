'use client';

import { useRouter } from 'next/navigation';
import { validDateParam } from '@/lib/timezone';

export default function DateFilter({
  date,
  basePath = '/admin',
}: {
  date: string;
  basePath?: string;
}) {
  const router = useRouter();

  return (
    <input
      type="date"
      value={date}
      onChange={(e) => {
        // The input fires on every keystroke while typing; only navigate once the
        // value is a complete, real date (not e.g. "0006-12-07" mid-typing).
        const value = validDateParam(e.target.value);
        if (value) router.push(`${basePath}?date=${value}`);
      }}
      className="rounded-md border border-zinc-200 bg-white px-2 py-1.5 text-sm text-zinc-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300"
    />
  );
}
