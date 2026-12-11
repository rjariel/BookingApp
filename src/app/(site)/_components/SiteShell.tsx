import type { BookCta } from '@/lib/public-site';
import { phYear, SITE } from '@/lib/public-site';
import CtaLink from './CtaLink';
import { FacebookIcon } from './icons';
import SiteEffects from './SiteEffects';
import SiteHeader from './SiteHeader';

type Props = {
  page: 'home' | 'gallery';
  cta: BookCta;
  /** Footer hours line, e.g. "10 AM–7 PM". */
  hoursShort: string;
  children: React.ReactNode;
};

/** Skip link, header, main, footer and the mobile booking bar, shared by both pages. */
export default function SiteShell({ page, cta, hoursShort, children }: Props) {
  const home = page === 'home' ? '' : '/';
  const footerCta: BookCta = cta.external ? cta : { ...cta, label: 'Book online' };

  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <SiteHeader page={page} cta={cta} />

      <main id="main" tabIndex={-1}>
        {children}
      </main>

      <footer className="tone-dark site-footer">
        <div className="wrap">
          <div className="footer-grid">
            <div className="footer-brand">
              <a href="/" className="logo">
                {/* biome-ignore lint/performance/noImgElement: small static logo PNG with fixed intrinsic size */}
                <img
                  src="/site/brand/thestudio-logo-white.png"
                  alt="The Studio — self-shoot photography studio"
                  width={321}
                  height={175}
                  loading="lazy"
                  decoding="async"
                />
              </a>
              <p>
                A self-shoot photography studio in Dasmariñas, Cavite. Your moment, your camera,
                your way.
              </p>
              <div className="footer-social">
                <a
                  href={SITE.facebookUrl}
                  target="_blank"
                  rel="noopener"
                  aria-label="The Studio on Facebook"
                >
                  <FacebookIcon />
                </a>
              </div>
            </div>
            <div className="footer-col">
              <h2 className="footer-col__title">Explore</h2>
              <ul>
                <li>
                  <a href={`${home}#experience`}>The Experience</a>
                </li>
                <li>
                  <a href="/gallery">Gallery</a>
                </li>
                <li>
                  <a href={`${home}#packages`}>Packages</a>
                </li>
              </ul>
            </div>
            <div className="footer-col">
              <h2 className="footer-col__title">Visit</h2>
              <ul>
                <li>{SITE.addressLine1}</li>
                <li>{SITE.addressLine2}</li>
                <li>
                  {SITE.daysShort}, {hoursShort}
                </li>
              </ul>
            </div>
            <div className="footer-col">
              <h2 className="footer-col__title">Contact</h2>
              <ul>
                <li>
                  <a href={SITE.phoneHref}>{SITE.phoneDisplay}</a>
                </li>
                <li>
                  <a href={`mailto:${SITE.email}`}>{SITE.email}</a>
                </li>
                <li>
                  <CtaLink cta={footerCta} />
                </li>
              </ul>
            </div>
          </div>
          <div className="footer-bottom">
            <span>© {phYear()} The Studio. All rights reserved.</span>
            <span>Design by JarielSolutions</span>
            <a className="footer-staff-link" href="/admin" rel="nofollow">
              Staff sign-in
            </a>
          </div>
        </div>
      </footer>

      <div className="mobile-cta-bar">
        <a className="btn btn-secondary" href={SITE.phoneHref}>
          Call
        </a>
        <CtaLink cta={cta} className="btn btn-primary" />
      </div>

      <SiteEffects />
    </>
  );
}
