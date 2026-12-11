/**
 * Public website (/ and /gallery) — acceptance checks from the design handoff
 * (clients/the-studio/projects/2026-website-design/handoff/bookingapp-website.md §16).
 * Runs against the dev database; the gallery uses its bundled photos unless a
 * Drive fixture is requested (see gallery.spec.ts).
 */
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

const VIEWPORTS = [
  { width: 1440, height: 900 },
  { width: 768, height: 1024 },
  { width: 390, height: 844 },
  { width: 375, height: 420 },
];

/** Scrolls to the bottom in steps, then waits for every image outside the carousel. */
async function scrollThrough(page: Page) {
  for (let y = 0; y <= (await page.evaluate(() => document.body.scrollHeight)); y += 400) {
    await page.evaluate((top) => window.scrollTo({ top, behavior: 'instant' }), y);
    await page.waitForTimeout(50);
  }
  await page.waitForFunction(
    () =>
      [...document.images].filter((i) => !i.closest('.hero__carousel')).every((i) => i.complete),
    undefined,
    { timeout: 30_000 },
  );
}

test.describe('routing', () => {
  test('home and gallery render their h1s', async ({ page }) => {
    const res = await page.goto('/');
    expect(res?.status()).toBe(200);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Your moment.Your camera.Your way.',
    );
    await expect(page.getByRole('button', { name: 'Sign in' })).toHaveCount(0);
    expect(res?.headers()['x-robots-tag']).toBeUndefined();
    await expect(page).toHaveTitle('The Studio — Self-Shoot Photography in Dasmariñas');

    const g = await page.goto('/gallery');
    expect(g?.status()).toBe(200);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      "Every session looks different. That's the point.",
    );
    await expect(
      page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Gallery' }),
    ).toHaveAttribute('aria-current', 'page');
  });
});

test.describe('CTAs and links', () => {
  for (const path of ['/', '/gallery']) {
    test(`${path}: booking CTAs go to /book, staff link only in the footer`, async ({ page }) => {
      await page.goto(path);
      const ctas = page.getByRole('link', { name: /^(Book a Session|Book online)$/ });
      expect(await ctas.count()).toBeGreaterThan(2);
      for (const link of await ctas.all()) {
        await expect(link).toHaveAttribute('href', '/book');
        expect(await link.getAttribute('target')).toBeNull();
      }
      expect(await page.content()).not.toContain('youcanbook.me');

      const staff = page.getByRole('link', { name: 'Staff sign-in' });
      await expect(staff).toHaveAttribute('href', '/admin');
      await expect(staff).toHaveAttribute('rel', /nofollow/);
      await expect(page.locator('header a[href="/admin"]')).toHaveCount(0);
      await expect(page.locator('#mobile-nav a[href="/admin"]')).toHaveCount(0);
      await expect(page.locator('.mobile-cta-bar a[href="/admin"]')).toHaveCount(0);
    });
  }

  test('at 390px the Staff sign-in link is not covered by the mobile bar', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await scrollThrough(page);
    await page.evaluate(() =>
      window.scrollTo({ top: document.body.scrollHeight, behavior: 'instant' }),
    );
    await page.waitForTimeout(300);
    const staff = page.getByRole('link', { name: 'Staff sign-in' });
    const box = await staff.boundingBox();
    expect(box).not.toBeNull();
    const hit = await page.evaluate(
      ({ x, y }) => (document.elementFromPoint(x, y) as HTMLElement | null)?.textContent,
      { x: (box?.x ?? 0) + (box?.width ?? 0) / 2, y: (box?.y ?? 0) + (box?.height ?? 0) / 2 },
    );
    expect(hit).toBe('Staff sign-in');
    expect(box?.height).toBeGreaterThanOrEqual(24);
  });

  test('with online booking off, CTAs say "Message us to book" (dev DB)', async ({ page }) => {
    // Uses the stored admin session to flip the dev setting, and always restores it.
    const setBooking = async (on: boolean) => {
      await page.goto('/admin/settings/online-booking');
      const box = page.getByRole('checkbox', { name: /Accept online bookings/ });
      await box.setChecked(on);
      await page.getByRole('button', { name: 'Save' }).click();
      await expect(page.getByText('Saved ✓')).toBeVisible();
    };
    await page.goto('/admin/settings/online-booking');
    const wasOn = await page.getByRole('checkbox', { name: /Accept online bookings/ }).isChecked();
    try {
      await setBooking(false);
      await page.goto('/');
      await expect(page.getByRole('link', { name: 'Book a Session' })).toHaveCount(0);
      const msg = page.getByRole('link', { name: 'Message us to book' });
      expect(await msg.count()).toBeGreaterThan(2);
      for (const link of await msg.all()) {
        await expect(link).toHaveAttribute('href', /facebook\.com\/thestudioselfshoot/);
      }
    } finally {
      await setBooking(wasOn);
    }
  });
});

test.describe('data integrity', () => {
  test('self-shoot cards and hero "from" price match /book', async ({ page }) => {
    await page.goto('/book');
    const book = await page.evaluate(() =>
      [...document.querySelectorAll('label:has(input[name="packageChoice"])')].map((label) => {
        const bar = label.querySelector('span.absolute');
        const [name, price] = [...(bar?.children ?? [])].map((s) => s.textContent?.trim());
        return { name, price };
      }),
    );
    const closed = await page.getByText('Online booking isn’t open right now').isVisible();
    test.skip(closed, 'Online booking is off on this database');
    expect(book.length).toBeGreaterThan(0);

    await page.goto('/');
    const home = await page.evaluate(() =>
      [...document.querySelectorAll('[data-testid="self-shoot-packages"] .package-card')].map(
        (card) => ({
          name: card.querySelector('h3')?.textContent?.trim(),
          price: card.querySelector('.package-card__price strong')?.textContent?.trim(),
        }),
      ),
    );
    expect(home).toEqual(book);

    // Hero "from" = the cheapest package of 30+ minutes (Basic, 10 min, is excluded).
    const durations = await page.evaluate(() =>
      [...document.querySelectorAll('[data-testid="self-shoot-packages"] .package-card')].map(
        (card) => ({
          price: Number(
            card.querySelector('.package-card__price strong')?.textContent?.replace(/[^\d.]/g, ''),
          ),
          duration: card.querySelector('.package-card__meta span')?.textContent ?? '',
        }),
      ),
    );
    const minutes = (d: string) =>
      d.includes('hr')
        ? Number(d.match(/(\d+) hr/)?.[1]) * 60 + Number(d.match(/(\d+) min/)?.[1] ?? 0)
        : Number(d.match(/(\d+) min/)?.[1]);
    const from = Math.min(
      ...durations.filter((d) => minutes(d.duration) >= 30).map((d) => d.price),
    );
    await expect(page.locator('.hero__meta strong').first()).toHaveText(
      `₱${from.toLocaleString('en-PH')}`,
    );
  });

  test('no testimonials, reviews, ratings or stars', async ({ page }) => {
    for (const path of ['/', '/gallery']) {
      await page.goto(path);
      // "Review your shots on the spot" is approved step copy, not social proof.
      const text = (await page.locator('body').innerText())
        .toLowerCase()
        .replace('review your shots', '');
      expect(text).not.toMatch(/testimonial|\breview|\brating|★|☆/);
    }
  });

  test('hours on the page come from the store-hours setting', async ({ page }) => {
    await page.goto('/admin/settings/store-hours');
    const times = await page
      .locator('input[type="time"]')
      .evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));
    test.skip(times.length < 2, 'store-hours form not found');
    const fmt = (hhmm: string) => {
      const [h = 0, m = 0] = hhmm.split(':').map(Number);
      return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
    };
    await page.goto('/');
    await expect(page.locator('#location')).toContainText(
      `Monday – Sunday, ${fmt(times[0] as string)} – ${fmt(times[1] as string)}`,
    );
  });
});

test.describe('isolation and visuals', () => {
  test.use({ colorScheme: 'dark' });

  test('the site stays light with its own fonts in dark mode', async ({ page }) => {
    await page.goto('/');
    const styles = await page.evaluate(() => {
      const cs = (sel: string) => getComputedStyle(document.querySelector(sel) as Element);
      return {
        body: getComputedStyle(document.body).backgroundColor,
        html: getComputedStyle(document.documentElement).backgroundColor,
        h1: cs('h1').fontFamily,
        p: cs('.concept p').fontFamily,
        eyebrowLight: cs('#experience .eyebrow').color,
        eyebrowDark: cs('.hero .eyebrow').color,
        justYou: cs('.why__statement .accent').color,
      };
    });
    expect(styles.body).toBe('rgb(255, 255, 255)');
    expect(styles.html).toBe('rgb(255, 255, 255)');
    expect(styles.h1).toMatch(/^"?Bricolage Grotesque/);
    expect(styles.p).toMatch(/^"?Plus Jakarta Sans/);
    expect(styles.eyebrowLight).toBe('rgb(132, 112, 11)');
    expect(styles.eyebrowDark).toBe('rgb(245, 235, 61)');
    expect(styles.justYou).toBe('rgb(245, 235, 61)');
    // No element of the site renders in Geist (the root layout only defines its variables).
    const geist = await page
      .locator('[data-site="public"] *')
      .evaluateAll(
        (els) => els.filter((e) => /geist/i.test(getComputedStyle(e).fontFamily)).length,
      );
    expect(geist).toBe(0);
  });

  test('/admin and /book keep the app look (no site fonts, dark mode intact)', async ({ page }) => {
    for (const path of ['/book', '/admin']) {
      await page.goto(path);
      const s = await page.evaluate(() => ({
        font: getComputedStyle(document.body).fontFamily,
        bg: getComputedStyle(document.body).backgroundColor,
        site: document.querySelector('[data-site]') !== null,
      }));
      expect(s.site).toBe(false);
      expect(s.font).not.toMatch(/Bricolage|Jakarta/);
      expect(s.bg).toBe('rgb(10, 10, 10)');
    }
  });

  for (const vp of VIEWPORTS) {
    test(`no overflow and every image loads at ${vp.width}×${vp.height}`, async ({ page }) => {
      await page.setViewportSize(vp);
      for (const path of ['/', '/gallery']) {
        await page.goto(path);
        await scrollThrough(page);
        const result = await page.evaluate(() => ({
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          // Carousel copies still clipped inside the moving track are lazy by design.
          broken: [...document.images]
            .filter((i) => !i.closest('.hero__carousel'))
            .filter((i) => !(i.complete && i.naturalWidth > 0))
            .map((i) => i.currentSrc || i.src),
          landscapeBundled: [...document.images]
            .filter((i) => i.src.includes('%2Fsite%2Fphotos') || i.src.includes('/site/photos/'))
            .filter((i) => i.naturalWidth > 0 && i.naturalHeight <= i.naturalWidth)
            .map((i) => i.src),
          mapPlaceholder: document.querySelectorAll('.location__map').length,
        }));
        expect(result.overflow, path).toBe(0);
        expect(result.broken, path).toEqual([]);
        expect(result.landscapeBundled, path).toEqual([]);
        expect(result.mapPlaceholder).toBe(0);
      }
    });
  }

  test('hero carousel images all load once they scroll into view', async ({ page }) => {
    await page.goto('/');
    const srcs = await page
      .locator('.hero__carousel img')
      .evaluateAll((imgs) => [...new Set(imgs.map((i) => (i as HTMLImageElement).src))]);
    expect(srcs.length).toBeGreaterThanOrEqual(6);
    for (const src of srcs) {
      const res = await page.request.get(src);
      expect(res.status(), src).toBe(200);
    }
  });
});

test.describe('interaction', () => {
  test('header condenses after scrolling', async ({ page }) => {
    await page.goto('/');
    const header = page.locator('.site-header');
    await page.evaluate(() => window.scrollTo(0, 100));
    await expect(header).toHaveClass(/is-condensed/);
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(header).not.toHaveClass(/is-condensed/);
  });

  test('mobile menu: open, Escape returns focus, links close it', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    const toggle = page.getByRole('button', { name: 'Open menu' });
    const nav = page.locator('#mobile-nav');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(nav).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(toggle).toBeFocused();

    await toggle.click();
    await nav.getByRole('link', { name: 'Packages' }).click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });

  test('closed mobile menu is out of the tab order and does not bleed into view', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto('/');
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press('Tab');
      const inMenu = await page.evaluate(
        () => document.activeElement?.closest('#mobile-nav') !== null,
      );
      expect(inMenu).toBe(false);
    }
    const bottom = await page.locator('#mobile-nav').evaluate((el) => el.getBoundingClientRect());
    expect(bottom.bottom).toBeLessThanOrEqual(0);
  });

  test('at 375×420 the open menu scrolls to the Book button and contact lines', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 420 });
    await page.goto('/');
    await page.getByRole('button', { name: 'Open menu' }).click();
    const nav = page.locator('#mobile-nav');
    const book = nav.getByRole('link', { name: 'Book a Session' });
    await book.scrollIntoViewIfNeeded();
    await expect(book).toBeInViewport();
    const contact = nav.locator('.mobile-nav-meta');
    await contact.scrollIntoViewIfNeeded();
    await expect(contact).toBeInViewport();
  });

  test('carousel pause toggle', async ({ page }) => {
    await page.goto('/');
    const toggle = page.getByRole('button', { name: 'Pause photo scroll' });
    await toggle.click();
    const play = page.getByRole('button', { name: 'Play photo scroll' });
    await expect(play).toHaveAttribute('aria-pressed', 'true');
    const states = await page
      .locator('.hero__col-track')
      .evaluateAll((els) => els.map((e) => getComputedStyle(e).animationPlayState));
    expect(states).toEqual(['paused', 'paused']);
    await play.click();
    await expect(page.getByRole('button', { name: 'Pause photo scroll' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  });

  test('gallery filter (bundled set) and chip states', async ({ page }) => {
    await page.goto('/gallery');
    await expect(page.locator('.gallery-grid')).toHaveAttribute('data-gallery-source', 'bundled');
    const solo = page.locator('.gallery-filters button', { hasText: 'Solo' });
    await solo.click();
    await expect(solo).toHaveAttribute('aria-pressed', 'true');
    await expect(solo).toHaveClass(/is-active/);
    const visible = page.locator('.gallery-grid .frame:not(.is-hidden)');
    for (const cats of await visible.evaluateAll((els) =>
      els.map((e) => e.getAttribute('data-categories') ?? ''),
    )) {
      expect(cats.split(' ')).toContain('solo');
    }
    await expect(page.getByText('Showing 2 photos')).toBeAttached();
    await page.locator('.gallery-filters button', { hasText: 'All' }).click();
    await expect(page.locator('.gallery-grid .frame.is-hidden')).toHaveCount(0);
    await expect(page.locator('.gallery-grid .frame')).toHaveCount(16);

    const couples = page.locator('.gallery-filters button', { hasText: 'Couples' });
    await couples.hover();
    await expect(couples).toHaveCSS('border-color', 'rgb(132, 112, 11)');
    const all = page.locator('.gallery-filters button', { hasText: 'All' });
    await expect(all).toHaveCSS('background-color', 'rgb(0, 0, 0)');
  });
});

test.describe('reduced motion and no JS', () => {
  test('reduced motion: carousel still, no toggle, reveals visible, no parallax', async ({
    browser,
  }) => {
    const ctx = await browser.newContext({ reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    await page.goto('http://localhost:3000/');
    const names = await page
      .locator('.hero__col-track')
      .evaluateAll((els) => els.map((e) => getComputedStyle(e).animationName));
    expect(names).toEqual(['none', 'none']);
    await expect(page.locator('.hero__carousel-toggle')).toBeHidden();
    const opacities = await page
      .locator('.reveal')
      .evaluateAll((els) => els.map((e) => getComputedStyle(e).opacity));
    expect(new Set(opacities)).toEqual(new Set(['1']));
    await page.evaluate(() => window.scrollTo(0, 2500));
    await page.waitForTimeout(200);
    await expect(page.locator('[data-parallax]')).not.toHaveAttribute('style', /transform/);
    await ctx.close();
  });

  test('without JavaScript every section is visible', async ({ browser }) => {
    const ctx = await browser.newContext({ javaScriptEnabled: false });
    const page = await ctx.newPage();
    await page.goto('http://localhost:3000/');
    const opacities = await page
      .locator('.reveal')
      .evaluateAll((els) => els.map((e) => getComputedStyle(e).opacity));
    expect(opacities.length).toBeGreaterThan(5);
    expect(new Set(opacities)).toEqual(new Set(['1']));
    await ctx.close();
  });

  test('jumping straight to /#location shows it', async ({ page }) => {
    await page.goto('/#location');
    await page.waitForTimeout(800);
    await expect(page.locator('#location .reveal')).toHaveCSS('opacity', '1');
  });
});

test.describe('accessibility', () => {
  // Reveals never arm under reduced motion, so axe sees every section settled.
  test.use({ contextOptions: { reducedMotion: 'reduce' } });

  test('first Tab focuses the skip link, which moves focus to main', async ({ page }) => {
    await page.goto('/');
    await page.keyboard.press('Tab');
    const skip = page.getByRole('link', { name: 'Skip to content' });
    await expect(skip).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('#main')).toBeFocused();
  });

  for (const path of ['/', '/gallery']) {
    test(`${path}: headings, decorative SVGs, focus rings, axe`, async ({ page }) => {
      await page.goto(path);
      // axe first, at the top of a fresh page (later steps scroll under the sticky header).
      const axe = await new AxeBuilder({ page }).analyze();
      const serious = axe.violations.filter((v) =>
        ['serious', 'critical'].includes(v.impact ?? ''),
      );
      expect(serious.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);

      const levels = await page
        .locator('h1, h2, h3, h4, h5, h6')
        .evaluateAll((els) => els.map((e) => Number(e.tagName[1])));
      expect(levels.filter((l) => l === 1)).toHaveLength(1);
      for (let i = 1; i < levels.length; i++) {
        expect((levels[i] as number) - (levels[i - 1] as number)).toBeLessThanOrEqual(1);
      }
      const unnamedSvgs = await page
        .locator('[data-site="public"] svg')
        .evaluateAll(
          (els) =>
            els.filter(
              (s) =>
                s.getAttribute('aria-hidden') !== 'true' &&
                !s.getAttribute('aria-label') &&
                !s.querySelector('title'),
            ).length,
        );
      expect(unnamedSvgs).toBe(0);

      for (const sel of ['.site-footer a[href="/gallery"]', '.footer-staff-link', '.skip-link']) {
        await page.locator(sel).first().focus();
        const outline = await page
          .locator(sel)
          .first()
          .evaluate((e) => getComputedStyle(e).outlineStyle);
        expect(outline, sel).not.toBe('none');
      }
    });
  }
});
