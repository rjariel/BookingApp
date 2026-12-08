import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { bookingReceipts } from '@/db/schema';
import { hasModule } from '@/lib/permissions';

// Full-size GCash receipt for an online booking, staff only. Served as an image
// (not a data URL link) so it opens in a new tab and can be zoomed.
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await hasModule('bookings'))) return new Response('Forbidden', { status: 403 });

  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response('Not found', { status: 404 });

  const [row] = await db
    .select({ image: bookingReceipts.image })
    .from(bookingReceipts)
    .where(eq(bookingReceipts.bookingId, id))
    .limit(1);
  const match = row?.image.match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/);
  if (!match?.[1] || !match[2]) return new Response('Not found', { status: 404 });

  return new Response(Buffer.from(match[2], 'base64'), {
    headers: {
      'Content-Type': match[1],
      'Cache-Control': 'private, no-store',
    },
  });
}
