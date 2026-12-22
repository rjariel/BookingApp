/**
 * Scrub personal data from the STAGING database (a Neon branch copied from
 * production). Money, bookings, stock and dates are left exactly as they are,
 * so calculations can be audited against real figures.
 *
 * Usage (never with the production env file):
 *   SANITIZE_CONFIRM_HOST=<staging host> npx tsx --env-file=.env.staging scripts/sanitize-staging.mts
 *
 * Refresh staging from prod: `neon branches reset staging --parent`, then run this again.
 *
 * Needs in the env file: DATABASE_URL_UNPOOLED (or DATABASE_URL), STAGING_PASSWORD.
 */

import { hash } from '@node-rs/argon2';
import postgres from 'postgres';

const PROD_HOST_MARKER = 'ep-wandering-cloud';

const url = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;
const password = process.env.STAGING_PASSWORD;
if (!url || !password) throw new Error('DATABASE_URL(_UNPOOLED) and STAGING_PASSWORD are required');

const host = new URL(url).hostname;
if (host.includes(PROD_HOST_MARKER))
  throw new Error(`Refusing: ${host} is the production database`);
if (process.env.SANITIZE_CONFIRM_HOST !== host) {
  throw new Error(`Refusing: set SANITIZE_CONFIRM_HOST=${host} to confirm this is staging`);
}

const sql = postgres(url, { max: 1 });

// Keys removed from activity_log.summary everywhere (any depth), and keys
// removed only from client/booking entries (elsewhere `name` is a package or item).
const PII_KEYS = ['email', 'phone', 'ip', 'sampleImage', 'receipt', 'image', 'photo'];
const CLIENT_KEYS = ['name', 'notes', 'note', 'clientName'];
// 1×1 grey JPEG.
const PLACEHOLDER_IMG =
  'data:image/gif;base64,R0lGODlhAQABAIAAAMLCwgAAACH5BAAAAAAALAAAAAABAAEAAAICRAEAOw==';

const passwordHash = await hash(password);

await sql.begin(async (tx) => {
  // Recursive jsonb key stripper, temporary to this session.
  await tx`
    create or replace function pg_temp.strip_keys(j jsonb, ks text[]) returns jsonb
    language sql immutable as $$
      select case jsonb_typeof(j)
        when 'object' then coalesce((select jsonb_object_agg(k, pg_temp.strip_keys(v, ks))
                                     from jsonb_each(j) as e(k, v) where not k = any(ks)), '{}'::jsonb)
        when 'array' then coalesce((select jsonb_agg(pg_temp.strip_keys(v, ks)) from jsonb_array_elements(j) v), '[]'::jsonb)
        else j end
    $$`;

  const r = {
    clients: await tx`
      update clients set
        name = 'Client ' || left(id::text, 8),
        phone = null,
        email = null,
        notes = null`,
    bookingNotes: await tx`update bookings set notes = null where notes is not null`,
    receipts: await tx`update booking_receipts set image = ${PLACEHOLDER_IMG}`,
    users: await tx`
      update users set
        email = coalesce(username, 'user-' || left(id::text, 8)) || '@staging.test',
        password_hash = ${passwordHash}`,
    employeePhotos: await tx`update employee_profiles set photo = null where photo is not null`,
    resetTokens: await tx`delete from password_reset_tokens`,
    logAll: await tx`
      update activity_log set summary = pg_temp.strip_keys(summary, ${PII_KEYS}::text[])
      where summary is not null`,
    logClient: await tx`
      update activity_log set summary = pg_temp.strip_keys(summary, ${CLIENT_KEYS}::text[])
      where summary is not null and entity_type in ('client', 'booking', 'online_booking')`,
  };

  for (const [k, v] of Object.entries(r)) console.log(`${k}: ${v.count} rows`);
});

// Report what's left, so a reviewer can see the scrub held.
const [check] = await sql`
  select
    (select count(*) from clients where phone is not null or email is not null or notes is not null)::int as clients_with_contact,
    (select count(*) from bookings where notes is not null)::int as bookings_with_notes,
    (select count(*) from users where email not like '%@staging.test')::int as users_real_email,
    (select count(*) from password_reset_tokens)::int as reset_tokens,
    (select count(*) from activity_log where summary::text ~* '"(email|phone|ip)"')::int as log_pii_keys`;
console.log('remaining:', check);

const logins =
  await sql`select coalesce(username, email) as login, name, role from users order by role, name`;
console.log('staging logins (all share STAGING_PASSWORD):');
for (const u of logins) console.log(`  ${u.login}  ${u.name ?? ''}  (${u.role})`);

await sql.end();
