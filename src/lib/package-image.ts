/** Largest package sample image accepted, as data-URL characters (~650 KB). */
export const PACKAGE_IMAGE_MAX_CHARS = 900_000;

const IMAGE_DATA_URL = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

export type PackageImageCheck = { ok: true } | { ok: false; error: string };

/** Checks an uploaded sample image is a JPEG/PNG/WebP data URL of a sane size. */
export function checkPackageImage(value: string): PackageImageCheck {
  if (!value) return { ok: false, error: 'Choose an image to upload.' };
  if (value.length > PACKAGE_IMAGE_MAX_CHARS) {
    return { ok: false, error: 'That image is too large. Try a smaller photo.' };
  }
  if (!IMAGE_DATA_URL.test(value)) {
    return { ok: false, error: 'The sample must be an image (JPG, PNG or WebP).' };
  }
  return { ok: true };
}

/** Public URL of a package's sample image; `v` busts the cache after a change. */
export function packageImageUrl(packageId: string, updatedAt: Date): string {
  return `/package-image/${packageId}?v=${updatedAt.getTime()}`;
}
