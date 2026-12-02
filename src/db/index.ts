import 'server-only';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from '@/db/schema';
import { env } from '@/env';

/**
 * Drizzle client over native Postgres driver (TCP).
 * Supports transactions for multi-step mutations (bookings, inventory, payments).
 * Slight cold-start overhead (~200-500ms) vs HTTP driver, but worth it for atomicity.
 */
// Neon suspends idle computes and drops their connections without telling
// the client; reusing such a socket hangs until the OS times out (~20s,
// ETIMEDOUT). Close idle connections well before that so a stale one is
// never reused, and fail fast if a connection can't be opened.
const client = postgres(env.DATABASE_URL, { idle_timeout: 20, connect_timeout: 10 });

export const db = drizzle(client, { schema });
export type Database = typeof db;
