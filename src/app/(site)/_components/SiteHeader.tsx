'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { BookCta } from '@/lib/public-site';
import { SITE } from '@/lib/public-site';
import CtaLink from './CtaLink';

type Props = { page: 'home' | 'gallery'; cta: BookCta };

/** Sticky header (condenses on scroll) + the full-screen mobile menu (<900px). */
export default function SiteHeader({ page, cta }: Props) {
  const [open, setOpen] = useState(false);
  const [condensed, setCondensed] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);
  // In-page anchors on the home page; full paths from the gallery.
  const home = page === 'home' ? '' : '/';
  const links = [
    { href: `${home}#experience`, label: 'The Experience' },
    { href: '/gallery', label: 'Gallery', current: page === 'gallery' },
    { href: `${home}#packages`, label: 'Packages' },
    { href: `${home}#location`, label: 'Location' },
  ];

  useEffect(() => {
    const onScroll = () => setCondensed(window.scrollY > 24);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    document.body.style.overflow = open ? 'hidden' : '';
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        toggleRef.current?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [open]);

  return (
    <>
      <header className={`site-header${condensed ? ' is-condensed' : ''}`}>
        <div className="wrap header-row">
          <a href="/" className="logo">
            {/* biome-ignore lint/performance/noImgElement: small static logo PNG with fixed intrinsic size */}
            <img
              src="/site/brand/thestudio-logo-black.png"
              alt="The Studio — self-shoot photography studio"
              width={321}
              height={175}
              loading="eager"
              decoding="async"
            />
          </a>
          <nav className="main-nav" aria-label="Primary">
            {links.map((l) => (
              <a key={l.label} href={l.href} aria-current={l.current ? 'page' : undefined}>
                {l.label}
              </a>
            ))}
          </nav>
          <div className="header-cta">
            <CtaLink cta={cta} className="btn btn-primary" />
            <button
              ref={toggleRef}
              type="button"
              className="nav-toggle"
              aria-label="Open menu"
              aria-expanded={open}
              aria-controls="mobile-nav"
              onClick={() => setOpen((v) => !v)}
            >
              <span />
            </button>
          </div>
        </div>
      </header>

      <nav id="mobile-nav" className={`mobile-nav${open ? ' is-open' : ''}`} aria-label="Mobile">
        {links.map((l) => (
          <a
            key={l.label}
            href={l.href}
            aria-current={l.current ? 'page' : undefined}
            onClick={close}
          >
            {l.label}
          </a>
        ))}
        <CtaLink cta={cta} className="btn btn-primary" />
        <div className="mobile-nav-meta">
          <span className="small">
            {SITE.addressLine1}, {SITE.addressLine2}
          </span>
          <span className="small">
            {SITE.phoneDisplay} · {SITE.email}
          </span>
        </div>
      </nav>
    </>
  );
}
