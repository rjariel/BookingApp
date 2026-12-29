/**
 * The Studio Selfshoot wordmark (from the brand Drive folder's logo.png).
 * Black text on light backgrounds, white text in dark mode. Height comes from
 * `className` (e.g. `h-8`); width follows the 480×265 ratio.
 */
export function BrandLogo({ alt, className = '' }: { alt: string; className?: string }) {
  return (
    <>
      {/* biome-ignore lint/performance/noImgElement: small static PNG with fixed intrinsic size */}
      <img
        src="/site/brand/selfshoot-logo-black.png"
        alt={alt}
        width={480}
        height={265}
        className={`w-auto dark:hidden ${className}`}
      />
      {/* biome-ignore lint/performance/noImgElement: small static PNG with fixed intrinsic size */}
      <img
        src="/site/brand/selfshoot-logo-white.png"
        alt={alt}
        width={480}
        height={265}
        className={`hidden w-auto dark:block ${className}`}
      />
    </>
  );
}
