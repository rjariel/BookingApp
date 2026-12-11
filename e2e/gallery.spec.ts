/**
 * Live Drive gallery, tested without Drive (design handoff §18.7).
 * Needs the server started with GALLERY_SOURCE=fixture; each test picks a
 * recorded listing in e2e/fixtures/gallery/<scenario>/ with x-gallery-fixture.
 */
import { expect, type Page, test } from '@playwright/test';
import sharp from 'sharp';

test.skip(
  process.env.GALLERY_SOURCE !== 'fixture',
  'Start the server and Playwright with GALLERY_SOURCE=fixture',
);

const useScenario = (scenario: string) =>
  test.use({ extraHTTPHeaders: { 'x-gallery-fixture': scenario } });

const chips = (page: Page) => page.locator('.gallery-filters button').allTextContents();
const visibleIds = (page: Page) =>
  page
    .locator('.gallery-grid .frame:not(.is-hidden)')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-photo-id')));

test.describe('full', () => {
  useScenario('full');

  test('filters come from folders, in order', async ({ page }) => {
    await page.goto('/gallery');
    await expect(page.locator('.gallery-grid')).toHaveAttribute('data-gallery-source', 'drive');
    expect(await chips(page)).toEqual(['All', 'Couples', 'Solo', 'Family', 'Prom Night']);
  });

  test('pinned first, duplicates merged, landscape spans two columns', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/gallery');
    await page.locator('.gallery-filters button', { hasText: 'Couples' }).click();
    expect((await visibleIds(page))[0]).toBe('fx-couples-first');

    await page.locator('.gallery-filters button', { hasText: 'All' }).click();
    const ids = await visibleIds(page);
    expect(ids.filter((id) => id?.startsWith('fx-dup'))).toEqual(['fx-dup-a']);
    await expect(page.locator('[data-photo-id="fx-dup-a"]')).toHaveAttribute(
      'data-categories',
      'couples family',
    );

    const wide = await page.locator('[data-photo-id="fx-family-wide"]').boundingBox();
    const tall = await page.locator('[data-photo-id="fx-solo-1"]').boundingBox();
    expect((wide?.width ?? 0) / (tall?.width ?? 1)).toBeGreaterThan(1.9);
  });

  test('alt text from the caption or generic; filenames never leak', async ({ page }) => {
    await page.goto('/gallery');
    await expect(page.locator('[data-photo-id="fx-couples-desc"] img')).toHaveAttribute(
      'alt',
      'Two friends laughing in graduation gowns against the gray backdrop',
    );
    const alts = await page
      .locator('.gallery-grid img')
      .evaluateAll((imgs) =>
        imgs
          .filter((i) => !i.closest('[data-photo-id="fx-couples-desc"]'))
          .map((i) => i.getAttribute('alt')),
      );
    for (const alt of alts) expect(alt).toMatch(/^.+ session photo taken at The Studio$/);
    const html = await page.content();
    expect(html).not.toContain('IMG_9999');
    expect(html).not.toContain('SECRET-NAME');
    await page.goto('/');
    expect(await page.content()).not.toContain('SECRET-NAME');
  });

  test('hero shows the 8 Featured photos twice, split 4/4', async ({ page }) => {
    await page.goto('/');
    for (const col of ['up', 'down']) {
      const srcs = await page
        .locator(`.hero__col--${col} img`)
        .evaluateAll((imgs) => imgs.map((i) => (i as HTMLImageElement).getAttribute('src')));
      expect(srcs).toHaveLength(8);
      expect(new Set(srcs).size).toBe(4);
      for (const s of srcs) expect(s).toMatch(/^\/gallery-image\/fx-feat-\d\?w=960/);
    }
  });

  test('?filter= preselects; unknown or hidden filters show All', async ({ page }) => {
    await page.goto('/gallery?filter=prom-night');
    await expect(
      page.locator('.gallery-filters button', { hasText: 'Prom Night' }),
    ).toHaveAttribute('aria-pressed', 'true');
    for (const f of ['birthday', 'nope']) {
      await page.goto(`/gallery?filter=${f}`);
      await expect(page.locator('.gallery-filters button', { hasText: 'All' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
    }
  });

  test('image route: allow-listed WebP, cache headers, width checks', async ({ request }) => {
    const res = await request.get('/gallery-image/fx-solo-1?w=480');
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type']).toBe('image/webp');
    expect(res.headers()['cache-control']).toBe(
      'public, max-age=3600, s-maxage=86400, stale-while-revalidate=600',
    );
    const meta = await sharp(await res.body()).metadata();
    expect(meta.width).toBeLessThanOrEqual(480);
    expect(meta.height ?? 0).toBeGreaterThan(meta.width ?? 0);

    expect((await request.get('/gallery-image/not-in-the-list?w=480')).status()).toBe(404);
    expect((await request.get('/gallery-image/fx-draft?w=480')).status()).toBe(404);
    expect((await request.get('/gallery-image/fx-solo-1?w=123')).status()).toBe(400);
  });

  test('reduced motion keeps the Drive carousel still', async ({ browser }) => {
    const ctx = await browser.newContext({
      reducedMotion: 'reduce',
      extraHTTPHeaders: { 'x-gallery-fixture': 'full' },
    });
    const page = await ctx.newPage();
    await page.goto('http://localhost:3000/');
    const names = await page
      .locator('.hero__col-track')
      .evaluateAll((els) => els.map((e) => getComputedStyle(e).animationName));
    expect(names).toEqual(['none', 'none']);
    await ctx.close();
  });
});

test.describe('empty', () => {
  useScenario('empty');

  test('falls back to the 16 approved photos and the bundled hero', async ({ page }) => {
    await page.goto('/gallery');
    await expect(page.locator('.gallery-grid')).toHaveAttribute('data-gallery-source', 'bundled');
    await expect(page.locator('.gallery-grid .frame')).toHaveCount(16);
    await expect(page.locator('.gallery-grid img').first()).toHaveAttribute(
      'alt',
      'A real photo from a session at The Studio — a toddler in a yellow party dress, hands under her chin, smiling beside a birthday balloon.',
    );
    await page.goto('/');
    const srcs = await page
      .locator('.hero__carousel img')
      .evaluateAll((imgs) => imgs.map((i) => (i as HTMLImageElement).src));
    expect(srcs.every((s) => s.includes('site%2Fphotos'))).toBe(true);
  });
});

test.describe('featured-empty', () => {
  useScenario('featured-empty');

  test('hero uses gallery photos', async ({ page }) => {
    await page.goto('/');
    const srcs = await page
      .locator('.hero__carousel img')
      .evaluateAll((imgs) => imgs.map((i) => i.getAttribute('src') ?? ''));
    expect(srcs.length).toBeGreaterThan(0);
    expect(srcs.every((s) => s.startsWith('/gallery-image/fe-'))).toBe(true);
  });
});

test.describe('error', () => {
  useScenario('error');

  test('page still works on the bundled set, with no error text', async ({ page }) => {
    const res = await page.goto('/gallery');
    expect(res?.status()).toBe(200);
    await expect(page.locator('.gallery-grid')).toHaveAttribute('data-gallery-source', 'bundled');
    await expect(page.locator('body')).not.toContainText(/error|403/i);
  });
});
