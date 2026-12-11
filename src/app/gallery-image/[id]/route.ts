import { getGallery, getGalleryImageSource } from '@/lib/gallery';
import { parseImageWidth, toWebp } from '@/lib/gallery/image';

const CACHE_OK = 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=600';

/**
 * A website gallery photo from Drive, resized to WebP. Only ids in the current
 * gallery are served, so this can never be used to read anything else the
 * service account can see. Not `immutable`: removed photos must leave CDNs
 * within a day.
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const width = parseImageWidth(new URL(req.url).searchParams.get('w'));
  if (width === null) return new Response('Bad width', { status: 400 });

  const gallery = await getGallery();
  if (id.startsWith('bundled:') || !gallery.photos[id]) {
    return new Response('Not found', { status: 404 });
  }

  let source: Buffer;
  try {
    source = await getGalleryImageSource(id);
  } catch (err) {
    const httpStatus = (err as { httpStatus?: number }).httpStatus;
    console.error('[gallery-image] upstream_failed', { fileId: id, httpStatus });
    const status = httpStatus === 404 ? 404 : 502;
    return new Response(status === 404 ? 'Not found' : 'Upstream error', {
      status,
      headers: { 'Cache-Control': 'no-store' },
    });
  }

  try {
    const body = await toWebp(source, width);
    return new Response(new Uint8Array(body), {
      headers: {
        'Content-Type': 'image/webp',
        'Cache-Control': CACHE_OK,
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (err) {
    console.error('[gallery-image] upstream_failed', {
      fileId: id,
      reason: (err as Error).message,
    });
    return new Response('Bad image', { status: 502, headers: { 'Cache-Control': 'no-store' } });
  }
}
