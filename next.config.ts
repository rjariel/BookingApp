import path from 'node:path';
import type { NextConfig } from 'next';

// Baseline security headers for every route. No full CSP yet: inline styles/
// data-URL images (logo, employee photos) would need careful allow-listing.
const securityHeaders = [
  // Don't let other sites embed the app in a frame (clickjacking).
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
];

const nextConfig: NextConfig = {
  turbopack: {
    root: path.join(__dirname),
  },
  poweredByHeader: false,
  images: {
    // Package sample images come from our own route with a ?v=<updated time>
    // cache-buster, so any query string is allowed (no `search` key).
    localPatterns: [{ pathname: '/package-image/**' }],
  },
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
};

export default nextConfig;
