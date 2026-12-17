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
