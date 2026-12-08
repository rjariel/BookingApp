import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { packageImages } from '@/db/schema';

// A package's sample image. Public on purpose (it's a sample photo meant for
// clients, e.g. the online booking page). URLs carry ?v=<updated time>, so a
// replaced image gets a new URL and the old one can be cached for long.
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response('Not found', { status: 404 });

  const [row] = await db
    .select({ image: packageImages.image })
    .from(packageImages)
    .where(eq(packageImages.packageId, id))
    .limit(1);
  const match = row?.image.match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/);
  if (!match?.[1] || !match[2]) return new Response('Not found', { status: 404 });

  return new Response(Buffer.from(match[2], 'base64'), {
    headers: {
      'Content-Type': match[1],
      'Cache-Control': 'public, max-age=86400',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
