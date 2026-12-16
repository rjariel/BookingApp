/**
 * Change requests on saved Finance entries (EOD report, cash in, withdrawal,
 * expense). Once an entry is saved, a staff change is a request that an admin
 * approves; an admin's edit applies directly. Pure helpers only: the DB work lives in
 * `src/app/admin/cashflow/edit-actions.ts`.
 */

export const CASH_EDIT_KINDS = [
  'cash_report',
  'cash_income',
  'cash_withdrawal',
  'expense',
] as const;
export type CashEditKind = (typeof CASH_EDIT_KINDS)[number];

/** Editable fields of one entry, as strings (amount always 2 decimals). */
export type CashEditValues = Record<string, string | null>;

/** The fields each kind of entry lets you change, in display order. */
export const CASH_EDIT_FIELDS: Record<CashEditKind, readonly string[]> = {
  cash_report: ['amount', 'notes'],
  cash_income: ['date', 'amount', 'source', 'notes'],
  cash_withdrawal: ['date', 'amount', 'reason', 'notes'],
  expense: ['date', 'amount', 'expenseTypeId', 'paymentModeId', 'description'],
};

export const CASH_EDIT_KIND_LABELS: Record<CashEditKind, string> = {
  cash_report: 'EOD report',
  cash_income: 'Cash in',
  cash_withdrawal: 'Withdrawal',
  expense: 'Expense',
};

export const CASH_EDIT_FIELD_LABELS: Record<string, string> = {
  date: 'Date',
  amount: 'Amount',
  source: 'Source',
  reason: 'Reason',
  notes: 'Notes',
  expenseTypeId: 'Category',
  paymentModeId: 'Payment method',
  description: 'Description',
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

/**
 * Only the fields of `kind` that `after` changes, with their new values: what
 * an edit writes. Fields it leaves alone (and keys that aren't fields of `kind`)
 * are left out, so they're never rewritten.
 */
export function changedValues(
  kind: CashEditKind,
  before: CashEditValues,
  after: CashEditValues,
): CashEditValues {
  const out: CashEditValues = {};
  for (const { field, to } of diffCashEdit(kind, before, after)) out[field] = to;
  return out;
}

/**
 * True when the entry no longer matches what it was when the change was asked
 * for (`asked`), so approving would overwrite a change nobody reviewed.
 */
export function isStaleRequest(
  kind: CashEditKind,
  current: CashEditValues,
  asked: CashEditValues,
): boolean {
  return diffCashEdit(kind, asked, current).length > 0;
}

export type Option = { id: string; name: string };

/** Lookups that turn saved ids (category, payment method) into names. */
export type EditOptions = {
  expenseTypes?: Option[];
  paymentModes?: Option[];
};

/** How one field's value reads to a person: ₱ amounts, names for ids, — for empty. */
export function showEditValue(field: string, value: string | null, options?: EditOptions): string {
  if (value === null || value === '') return '—';
  if (field === 'amount') {
    return `₱${parseFloat(value).toLocaleString('en-PH', { minimumFractionDigits: 2 })}`;
  }
  if (field === 'expenseTypeId') {
    return options?.expenseTypes?.find((t) => t.id === value)?.name ?? 'Unknown category';
  }
  if (field === 'paymentModeId') {
    return options?.paymentModes?.find((m) => m.id === value)?.name ?? 'Unknown method';
  }
  return value;
}
