import { gallerySource } from '@/lib/gallery/config';

// Runs once when the server starts: refuse to boot with the test-only gallery
// fixture mode on a production deployment.
export function register() {
  gallerySource();
}
