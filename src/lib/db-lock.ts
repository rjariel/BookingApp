import 'server-only';
import { type AnyColumn, type SQL, sql } from 'drizzle-orm';
import type { db } from '@/db';

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Make saves that share `key` take turns until this transaction ends (a
 * Postgres transaction-level advisory lock). A double click, a retry or a
 * second tab then sees what the first save wrote, instead of both reading the
 * old state and both writing: no money row is ever recorded twice.
 */
export async function lockKey(tx: Tx, key: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${key}))`);
}

/** How long an identical new entry by the same person counts as a repeat submit. */
export const REPEAT_WINDOW_SECONDS = 120;

export const REPEAT_ERROR =
  'You just saved this same entry, so it was not saved again. If it really is a second one, add a note or description that tells them apart.';

/** Start of the repeat window, for `created_at >= …`. */
export function repeatSince(): Date {
  return new Date(Date.now() - REPEAT_WINDOW_SECONDS * 1000);
}

/** `column = value`, where two empty (null) values also count as the same. */
export function sameValue(column: AnyColumn, value: unknown): SQL {
  return sql`${column} is not distinct from ${value}`;
}
