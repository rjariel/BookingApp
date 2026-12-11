// Decorative icons for the public site. All aria-hidden: the text next to
// them (or the link's aria-label) carries the meaning.

export function CheckIcon() {
  return (
    <svg
      aria-hidden="true"
      width="20"
      height="20"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
    >
      <path d="M4 10l4 4 8-9" />
    </svg>
  );
}

function StrokeIcon({ children }: { children: React.ReactNode }) {
  return (
    <svg
      aria-hidden="true"
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
    >
      {children}
    </svg>
  );
}

export function PinIcon() {
  return (
    <StrokeIcon>
      <path d="M12 21s7-7.5 7-12a7 7 0 10-14 0c0 4.5 7 12 7 12z" />
      <circle cx="12" cy="9" r="2.5" />
    </StrokeIcon>
  );
}

export function ClockIcon() {
  return (
    <StrokeIcon>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3.5 2" />
    </StrokeIcon>
  );
}

export function PhoneIcon() {
  return (
    <StrokeIcon>
      <path d="M4 4h4l2 5-2.5 1.5a12 12 0 006 6L15 14l5 2v4a2 2 0 01-2 2C9.6 22 2 14.4 2 6a2 2 0 012-2z" />
    </StrokeIcon>
  );
}

export function MailIcon() {
  return (
    <StrokeIcon>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M3 7l9 6 9-6" />
    </StrokeIcon>
  );
}

export function FacebookIcon() {
  return (
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
      <path d="M13.5 21v-7.5h2.5l.5-3H13.5V8.3c0-.9.3-1.5 1.6-1.5H16.5V4.2C16.2 4.1 15.1 4 13.9 4c-2.5 0-4.2 1.5-4.2 4.3V10.5H7v3h2.7V21h3.8z" />
    </svg>
  );
}

export function PauseIcon() {
  return (
    <svg
      className="icon-pause"
      aria-hidden="true"
      width="14"
      height="14"
      viewBox="0 0 14 14"
      fill="currentColor"
    >
      <rect x="2" y="1" width="3.5" height="12" rx="0.75" />
      <rect x="8.5" y="1" width="3.5" height="12" rx="0.75" />
    </svg>
  );
}

export function PlayIcon() {
  return (
    <svg
      className="icon-play"
      aria-hidden="true"
      width="14"
      height="14"
      viewBox="0 0 14 14"
      fill="currentColor"
    >
      <path d="M2.5 1.2c0-.9 1-1.4 1.7-.9l8.4 5.8c.6.4.6 1.3 0 1.7l-8.4 5.8c-.7.5-1.7 0-1.7-.9V1.2z" />
    </svg>
  );
}
