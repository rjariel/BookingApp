import { describe, expect, it, vi } from 'vitest';
import { bookingPayments } from '@/db/schema';
import { recordBucketChange } from './booking-payments';

// The real client opens a Postgres connection and is server-only; these tests
// pass their own fake executor, so the module-level `db` is never used.
vi.mock('@/db', () => ({ db: {} }));

/**
 * A fake Drizzle executor that records the calls `recordBucketChange` makes.
 * `latestRows` is what the "latest payment in this bucket" select returns.
 */
function fakeExecutor(latestRows: { id: string }[] = []) {
  const inserts: { table: unknown; values: Record<string, unknown> }[] = [];
  const updates: { table: unknown; set: Record<string, unknown> }[] = [];
  let selects = 0;

  const ex = {
    insert: (table: unknown) => ({
      values: async (values: Record<string, unknown>) => {
        inserts.push({ table, values });
      },
    }),
    select: () => {
      selects += 1;
      const chain = {
        from: () => chain,
        where: () => chain,
        orderBy: () => chain,
        limit: async () => latestRows,
      };
      return chain;
    },
    update: (table: unknown) => ({
      set: (set: Record<string, unknown>) => ({
        where: async () => {
          updates.push({ table, set });
        },
      }),
    }),
  };

  return {
    // biome-ignore lint/suspicious/noExplicitAny: test double for the Drizzle executor
    ex: ex as any,
    inserts,
    updates,
    selectCount: () => selects,
  };
}

const base = {
  bookingId: 'booking-1',
  bucket: 'package' as const,
  recordedBy: 'user-1',
};

describe('recordBucketChange', () => {
  it('records a first payment as one ledger row for the full amount', async () => {
    const f = fakeExecutor();
    await recordBucketChange(f.ex, {
      ...base,
      oldAmount: 0,
      newAmount: 1199,
      oldModeId: null,
      newModeId: 'gcash',
    });
    expect(f.inserts).toHaveLength(1);
    expect(f.inserts[0]?.table).toBe(bookingPayments);
    expect(f.inserts[0]?.values).toEqual({
      bookingId: 'booking-1',
      bucket: 'package',
      amount: '1199.00',
      paymentModeId: 'gcash',
      recordedBy: 'user-1',
    });
    expect(f.updates).toHaveLength(0);
  });

  it('records a split payment as one row per method, the rest on the main method', async () => {
    // ₱250 add-ons: ₱150 GCash (main) + ₱100 cash.
    const f = fakeExecutor();
    await recordBucketChange(f.ex, {
      ...base,
      bucket: 'addons',
      oldAmount: 0,
      newAmount: 250,
      oldModeId: null,
      newModeId: 'gcash',
      splits: [{ modeId: 'cash', amount: 100 }],
    });
    expect(f.inserts.map((i) => [i.values.paymentModeId, i.values.amount])).toEqual([
      ['gcash', '150.00'],
      ['cash', '100.00'],
    ]);
    expect(f.inserts.every((i) => i.values.bucket === 'addons')).toBe(true);
  });

  it('ignores splits on a correction downward', async () => {
    const f = fakeExecutor();
    await recordBucketChange(f.ex, {
      ...base,
      oldAmount: 500,
      newAmount: 400,
      oldModeId: 'cash',
      newModeId: 'cash',
      splits: [{ modeId: 'gcash', amount: 50 }],
    });
    expect(f.inserts).toHaveLength(1);
    expect(f.inserts[0]?.values.amount).toBe('-100.00');
  });

  it('records only the difference when a balance is paid later', async () => {
    // ₱1,199 GCash deposit, then ₱500 cash at the door → total ₱1,699.
    const f = fakeExecutor();
    await recordBucketChange(f.ex, {
      ...base,
      oldAmount: 1199,
      newAmount: 1699,
      oldModeId: 'gcash',
      newModeId: 'cash',
    });
    expect(f.inserts).toHaveLength(1);
    expect(f.inserts[0]?.values.amount).toBe('500.00');
    expect(f.inserts[0]?.values.paymentModeId).toBe('cash');
    // A new payment never rewrites the method of earlier ones.
    expect(f.updates).toHaveLength(0);
  });

  it('records a negative row for a correction downward', async () => {
    const f = fakeExecutor();
    await recordBucketChange(f.ex, {
      ...base,
      oldAmount: 149,
      newAmount: 100,
      oldModeId: 'cash',
      newModeId: 'cash',
    });
    expect(f.inserts).toHaveLength(1);
    expect(f.inserts[0]?.values.amount).toBe('-49.00');
  });

  it('rounds the difference to centavos (no float noise)', async () => {
    const f = fakeExecutor();
    await recordBucketChange(f.ex, {
      ...base,
      oldAmount: 0.1,
      newAmount: 0.3,
      oldModeId: null,
      newModeId: 'cash',
    });
    expect(f.inserts[0]?.values.amount).toBe('0.20');
  });

  it('dates the row when the money was collected, for a late entry', async () => {
    const paidAt = new Date('2026-12-07T02:00:00Z');
    const f = fakeExecutor();
    await recordBucketChange(f.ex, {
      ...base,
      bucket: 'addons',
      oldAmount: 0,
      newAmount: 300,
      oldModeId: null,
      newModeId: 'cash',
      paidAt,
    });
    expect(f.inserts[0]?.values.paidAt).toBe(paidAt);
    expect(f.inserts[0]?.values.bucket).toBe('addons');
  });

  it('leaves paidAt to the database default when not given', async () => {
    const f = fakeExecutor();
    await recordBucketChange(f.ex, {
      ...base,
      oldAmount: 0,
      newAmount: 500,
      oldModeId: null,
      newModeId: 'cash',
    });
    expect(f.inserts[0]?.values).not.toHaveProperty('paidAt');
  });

  it('does nothing when neither the amount nor the method changed', async () => {
    const f = fakeExecutor([{ id: 'p1' }]);
    await recordBucketChange(f.ex, {
      ...base,
      oldAmount: 500,
      newAmount: 500,
      oldModeId: 'cash',
      newModeId: 'cash',
    });
    expect(f.inserts).toHaveLength(0);
    expect(f.updates).toHaveLength(0);
    expect(f.selectCount()).toBe(0);
  });

  it('treats an amount change below half a centavo as no change', async () => {
    const f = fakeExecutor();
    await recordBucketChange(f.ex, {
      ...base,
      oldAmount: 500,
      newAmount: 500.004,
      oldModeId: 'cash',
      newModeId: 'cash',
    });
    expect(f.inserts).toHaveLength(0);
  });

  it('a zero ₱0 → ₱0 add-ons bucket on a new booking writes nothing', async () => {
    const f = fakeExecutor();
    await recordBucketChange(f.ex, {
      ...base,
      bucket: 'addons',
      oldAmount: 0,
      newAmount: 0,
      oldModeId: null,
      newModeId: null,
    });
    expect(f.inserts).toHaveLength(0);
    expect(f.updates).toHaveLength(0);
  });

  it('on a method-only change, re-labels only the latest payment', async () => {
    const f = fakeExecutor([{ id: 'latest-row' }]);
    await recordBucketChange(f.ex, {
      ...base,
      oldAmount: 949,
      newAmount: 949,
      oldModeId: 'cash',
      newModeId: 'gcash',
    });
    expect(f.inserts).toHaveLength(0);
    expect(f.selectCount()).toBe(1);
    expect(f.updates).toEqual([{ table: bookingPayments, set: { paymentModeId: 'gcash' } }]);
  });

  it('treats undefined and null methods as the same (no update)', async () => {
    const f = fakeExecutor([{ id: 'p1' }]);
    await recordBucketChange(f.ex, {
      ...base,
      oldAmount: 100,
      newAmount: 100,
      oldModeId: undefined as unknown as null,
      newModeId: null,
    });
    expect(f.selectCount()).toBe(0);
    expect(f.updates).toHaveLength(0);
  });

  it('on a method-only change with no ledger rows yet, updates nothing', async () => {
    const f = fakeExecutor([]);
    await recordBucketChange(f.ex, {
      ...base,
      oldAmount: 0,
      newAmount: 0,
      oldModeId: null,
      newModeId: 'gcash',
    });
    expect(f.selectCount()).toBe(1);
    expect(f.updates).toHaveLength(0);
    expect(f.inserts).toHaveLength(0);
  });
});
