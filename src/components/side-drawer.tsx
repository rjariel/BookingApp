/**
 * Shared look of the app's side drawers: a <dialog> that slides in from the
 * right (full screen on phones). The animation is `.side-drawer` in globals.css.
 * Add the background and border colours next to it.
 */
export const SIDE_DRAWER =
  'side-drawer my-0 mr-0 ml-auto h-dvh max-h-none w-full max-w-none overflow-hidden border-0 p-0 text-left shadow-2xl sm:w-[460px] sm:border-l';

/** True when it's fine to leave: nothing typed, no form open any more, or the user agrees. */
export function canLeave(dirty: boolean, drawer: HTMLElement | null): boolean {
  if (!dirty || !drawer?.querySelector('form')) return true;
  return window.confirm('You have changes that aren’t saved. Discard them?');
}

/** Title and close button across the top of a form drawer. */
export function DrawerHeader({
  titleId,
  title,
  onClose,
}: {
  titleId: string;
  title: string;
  onClose: () => void;
}) {
  return (
    <header className="flex items-center justify-between gap-4 border-b border-zinc-200 px-5 py-4 dark:border-zinc-800">
      <h2 id={titleId} className="text-base font-semibold">
        {title}
      </h2>
      <button
        type="button"
        onClick={onClose}
        aria-label="Close"
        className="-m-1 rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-900 dark:hover:text-zinc-200"
      >
        <svg
          viewBox="0 0 24 24"
          className="h-5 w-5"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          aria-hidden="true"
        >
          <path d="M6 6l12 12M18 6 6 18" />
        </svg>
      </button>
    </header>
  );
}
