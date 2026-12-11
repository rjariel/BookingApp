// The staff login moved to /admin. Permanent (308) redirect that keeps the
// query string (?reset=1, ?callbackUrl=) and stays out of search results.
export function GET(req: Request) {
  const { search } = new URL(req.url);
  return new Response(null, {
    status: 308,
    headers: { Location: `/admin${search}`, 'X-Robots-Tag': 'noindex, nofollow' },
  });
}
