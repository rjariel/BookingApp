import { describe, expect, it } from 'vitest';
import { checkPackageImage, PACKAGE_IMAGE_MAX_CHARS, packageImageUrl } from './package-image';

describe('checkPackageImage', () => {
  it('accepts a JPEG data URL', () => {
    expect(checkPackageImage('data:image/jpeg;base64,/9j/4AAQ')).toEqual({ ok: true });
  });
  it('rejects empty, non-image and oversized values', () => {
    expect(checkPackageImage('').ok).toBe(false);
    expect(checkPackageImage('data:text/html;base64,PGh0bWw+').ok).toBe(false);
    expect(checkPackageImage('https://example.com/a.jpg').ok).toBe(false);
    const big = `data:image/jpeg;base64,${'A'.repeat(PACKAGE_IMAGE_MAX_CHARS)}`;
    expect(checkPackageImage(big).ok).toBe(false);
  });
});

describe('packageImageUrl', () => {
  it('versions the URL by the last change', () => {
    expect(packageImageUrl('abc', new Date(1000))).toBe('/package-image/abc?v=1000');
  });
});
