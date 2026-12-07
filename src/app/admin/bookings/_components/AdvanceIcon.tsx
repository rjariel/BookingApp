/**
 * Advance booking marker: a small violet calendar icon shown before the client
 * name everywhere a booking is listed. The label is the tooltip and the
 * screen-reader text, e.g. "Advance booking: session Wed, Dec 9".
 */
export default function AdvanceIcon({ label }: { label: string }) {
  return (
    <span title={label} className="inline-flex shrink-0 text-violet-600 dark:text-violet-400">
      <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true" className="h-3.5 w-3.5">
        <path
          fillRule="evenodd"
          d="M5.75 2a.75.75 0 0 1 .75.75V4h7V2.75a.75.75 0 0 1 1.5 0V4h.25A2.75 2.75 0 0 1 18 6.75v8.5A2.75 2.75 0 0 1 15.25 18H4.75A2.75 2.75 0 0 1 2 15.25v-8.5A2.75 2.75 0 0 1 4.75 4H5V2.75A.75.75 0 0 1 5.75 2Zm-1 5.5c-.69 0-1.25.56-1.25 1.25v6.5c0 .69.56 1.25 1.25 1.25h10.5c.69 0 1.25-.56 1.25-1.25v-6.5c0-.69-.56-1.25-1.25-1.25H4.75Z"
          clipRule="evenodd"
        />
      </svg>
      <span className="sr-only">{label}</span>
    </span>
  );
}
