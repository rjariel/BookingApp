/**
 * Change requests on saved Cash Flow entries (EOD report, income, withdrawal).
 * Staff ask, an admin approves; admins edit directly. Pure helpers only: the
 * DB work lives in `src/app/admin/cashflow/edit-actions.ts`.
 */

export const CASH_EDIT_KINDS = ['cash_report', 'cash_income', 'cash_withdrawal'] as const;
export type CashEditKind = (typeof CASH_EDIT_KINDS)[number];

/** Editable fields of one entry, as strings (amount always 2 decimals). */
export type CashEditValues = Record<string, string | null>;

/** The fields each kind of entry lets you change, in display order. */
export const CASH_EDIT_FIELDS: Record<CashEditKind, readonly string[]> = {
  cash_report: ['amount', 'notes'],
  cash_income: ['date', 'amount', 'source', 'notes'],
  cash_withdrawal: ['date', 'amount', 'reason', 'notes'],
};

export const CASH_EDIT_KIND_LABELS: Record<CashEditKind, string> = {
  cash_report: 'EOD report',
  cash_income: 'Cash income',
  cash_withdrawal: 'Withdrawal',
};

export const CASH_EDIT_FIELD_LABELS: Record<string, string> = {
  date: 'Date',
  amount: 'Amount',
  source: 'Source',
  reason: 'Reason',
  notes: 'Notes',
};

/** "1000" / 1000 / "1000.00" → "1000.00", so saved and typed amounts compare equal. */
export function normalizeAmount(value: string | number): string {
  return Number(value).toFixed(2);
}

/** Empty or whitespace-only text is stored as null. */
export function normalizeText(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? '';
  return trimmed === '' ? null : trimmed;
}

export type CashEditChange = { field: string; from: string | null; to: string | null };

/** The fields of `kind` whose value differs between `before` and `after`. */
export function diffCashEdit(
  kind: CashEditKind,
  before: CashEditValues,
  after: CashEditValues,
): CashEditChange[] {
  const changes: CashEditChange[] = [];
  for (const field of CASH_EDIT_FIELDS[kind]) {
    const from = before[field] ?? null;
    const to = after[field] ?? null;
    if (from !== to) changes.push({ field, from, to });
  }
  return changes;
}
