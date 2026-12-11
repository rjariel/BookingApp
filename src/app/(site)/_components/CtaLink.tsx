import type { BookCta } from '@/lib/public-site';

/**
 * A booking CTA. Plain <a> (a full page load), so the website's stylesheet
 * never stays loaded on /book. Facebook (booking switched off) opens a new tab.
 */
export default function CtaLink({ cta, className }: { cta: BookCta; className?: string }) {
  return cta.external ? (
    <a className={className} href={cta.href} target="_blank" rel="noopener">
      {cta.label}
    </a>
  ) : (
    <a className={className} href={cta.href}>
      {cta.label}
    </a>
  );
}
