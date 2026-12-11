'use client';

import { useEffect } from 'react';

/**
 * Scroll reveal and the studio-photo parallax. Content is visible without JS:
 * reveals are only "armed" after mount, with motion allowed, and anything
 * already on screen (or scrolled past) is marked visible first.
 */
export default function SiteEffects() {
  useEffect(() => {
    const root = document.querySelector<HTMLElement>('[data-site="public"]');
    if (!root || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    // ── Reveal ──────────────────────────────────────────────────────
    const pending = new Set(root.querySelectorAll<HTMLElement>('.reveal'));
    const show = (el: HTMLElement) => {
      el.classList.add('is-visible');
      pending.delete(el);
      observer?.unobserve(el);
    };
    const revealReached = () => {
      const vh = window.innerHeight;
      for (const el of pending) if (el.getBoundingClientRect().top < vh) show(el);
    };
    const observer =
      'IntersectionObserver' in window
        ? new IntersectionObserver(
            (entries) => {
              for (const e of entries) if (e.isIntersecting) show(e.target as HTMLElement);
            },
            { threshold: 0.15, rootMargin: '0px 0px -8% 0px' },
          )
        : null;
    revealReached();
    root.dataset.reveal = 'armed';
    for (const el of pending) observer?.observe(el);

    // ── Parallax ────────────────────────────────────────────────────
    const plates = root.querySelectorAll<HTMLElement>('[data-parallax]');
    let ticking = false;
    const applyParallax = () => {
      ticking = false;
      const vh = window.innerHeight || 1;
      for (const el of plates) {
        const rect = el.getBoundingClientRect();
        if (rect.bottom < 0 || rect.top > vh) continue;
        const progress = (rect.top + rect.height / 2 - vh / 2) / vh;
        const amplitude = Math.min(rect.height * 0.05, 28);
        const offset = Math.max(-amplitude, Math.min(amplitude, progress * amplitude * 2));
        el.style.transform = `translateY(${offset.toFixed(1)}px) scale(1.08)`;
      }
    };
    const onScroll = () => {
      revealReached();
      if (plates.length && !ticking) {
        ticking = true;
        requestAnimationFrame(applyParallax);
      }
    };
    applyParallax();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    window.addEventListener('hashchange', revealReached);
    window.addEventListener('load', revealReached);
    return () => {
      observer?.disconnect();
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      window.removeEventListener('hashchange', revealReached);
      window.removeEventListener('load', revealReached);
      delete root.dataset.reveal;
    };
  }, []);

  return null;
}
