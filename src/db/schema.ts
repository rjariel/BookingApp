import { relations, sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

/**
 * Full forward-compatible schema (all roadmap phases).
 * Phases 2-7 read/write these tables; Phase 0 just creates them.
 * Money is numeric(10,2); time is stored UTC (timestamptz).
 */

// ── Enums ──────────────────────────────────────────────────────────────
// `client` is included now so adding self-service login later needs no enum migration.
export const userRole = pgEnum('user_role', ['admin', 'staff', 'client']);
export const moduleSlug = pgEnum('module_slug', [
  'dashboard',
  'bookings',
  'inventory',
  'packages',
  'addons',
  'payment_modes',
  'expense_types',
  'expenses',
  'cashflow',
  'settings',
  'activity_log',
  'employees',
  'duty',
  'audit',
]);
export const salaryType = pgEnum('salary_type', ['monthly', 'daily', 'hourly']);
export const bookingStatus = pgEnum('booking_status', [
  'pending',
  'confirmed',
  'completed',
  'cancelled',
  'no_show',
  'rebooked',
]);
export const paymentStatus = pgEnum('payment_status', ['unpaid', 'partial', 'paid']);
export const stockLedgerType = pgEnum('stock_ledger_type', [
  'usage',
  'restock',
  'adjustment',
  'wastage',
]);
export const cashAdvanceType = pgEnum('cash_advance_type', ['advance', 'repayment']);
// Which of a booking's two money buckets a payment belongs to.
export const cashEditEntity = pgEnum('cash_edit_entity', [
  'cash_report',
  'cash_income',
  'cash_withdrawal',
  'expense',
  // A booking's recorded payments (entity id = booking id): lowering an amount
  // already paid, or changing how it was paid. A new payment is not an edit.
  'booking_payment',
]);
export const cashEditStatus = pgEnum('cash_edit_status', [
  'pending',
  'approved',
  'rejected',
  'superseded',
]);
export const paymentBucket = pgEnum('payment_bucket', ['package', 'addons']);
// A submitted Daily Closing: approved (automatically when every check passed, or
// by an admin), waiting for an admin, or sent back to staff to resubmit.
export const dailyClosingStatus = pgEnum('daily_closing_status', [
  'approved',
  'needs_review',
  'rejected',
]);

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .defaultNow()
    .notNull()
    .$onUpdate(() => new Date()),
};

// ── Roles (RBAC) ──────────────────────────────────────────────────────
export const roles = pgTable('roles', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull().unique(),
  slug: text('slug').notNull().unique(),
  description: text('description'),
  /** Ties this role to the admin/staff/client tier for auth guards. */
  baseRole: userRole('base_role').notNull().default('staff'),
  /** System roles (Administrator, Staff, Client) cannot be deleted. */
  isSystem: boolean('is_system').notNull().default(false),
  /** Hex color for the badge, e.g. "#6366f1". */
  color: text('color').notNull().default('#6b7280'),
  ...timestamps,
});

export const rolePermissions = pgTable(
  'role_permissions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    roleId: uuid('role_id')
      .notNull()
      .references(() => roles.id, { onDelete: 'cascade' }),
    module: moduleSlug('module').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [unique().on(t.roleId, t.module)],
);

// ── Identity ───────────────────────────────────────────────────────────
export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').notNull().unique(),
  username: text('username').unique(),
  passwordHash: text('password_hash').notNull(),
  name: text('name'),
  role: userRole('role').notNull().default('staff'),
  /** FK to roles table; null means use base role defaults. */
  roleId: uuid('role_id').references(() => roles.id, { onDelete: 'set null' }),
  active: boolean('active').notNull().default(true),
  ...timestamps,
});

/** @deprecated — replaced by role_permissions. Kept for safe migration. */
export const userPermissions = pgTable('user_permissions', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  module: moduleSlug('module').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const clients = pgTable('clients', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  phone: text('phone'),
  email: text('email'),
  notes: text('notes'),
  // Nullable now; attaches to an auth user when client login ships.
  userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
  ...timestamps,
});

// ── Catalog ────────────────────────────────────────────────────────────
export const inventoryItems = pgTable('inventory_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  price: numeric('price', { precision: 10, scale: 2 }).notNull().default('0'),
  description: text('description'),
  quantity: integer('quantity').notNull().default(0),
  reorderLevel: integer('reorder_level').notNull().default(0),
  active: boolean('active').notNull().default(true),
  ...timestamps,
});

export const packages = pgTable('packages', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  price: numeric('price', { precision: 10, scale: 2 }).notNull().default('0'),
  durationMin: integer('duration_min').notNull().default(60),
  details: text('details'),
  active: boolean('active').notNull().default(true),
  ...timestamps,
});

// Sample photo shown for a package (JPEG data URL, shrunk in the browser before
// upload). Its own table so ordinary package queries don't load the image.
export const packageImages = pgTable('package_images', {
  packageId: uuid('package_id')
    .primaryKey()
    .references(() => packages.id, { onDelete: 'cascade' }),
  image: text('image').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const packageItems = pgTable('package_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  packageId: uuid('package_id')
    .notNull()
    .references(() => packages.id, { onDelete: 'cascade' }),
  itemId: uuid('item_id')
    .notNull()
    .references(() => inventoryItems.id, { onDelete: 'restrict' }),
  qty: integer('qty').notNull().default(1),
  ...timestamps,
});

export const addons = pgTable('addons', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  price: numeric('price', { precision: 10, scale: 2 }).notNull().default('0'),
  // When set, the add-on costs this % of the booking's package price instead of
  // `price` (e.g. 50 for the rescheduling fee). Priced when added to a booking.
  pricePercent: numeric('price_percent', { precision: 5, scale: 2 }),
  // NULL = global add-on; set = custom add-on for that package
  packageId: uuid('package_id').references(() => packages.id, { onDelete: 'cascade' }),
  active: boolean('active').notNull().default(true),
  ...timestamps,
});

export const packageAddons = pgTable('package_addons', {
  id: uuid('id').primaryKey().defaultRandom(),
  packageId: uuid('package_id')
    .notNull()
    .references(() => packages.id, { onDelete: 'cascade' }),
  addonId: uuid('addon_id')
    .notNull()
    .references(() => addons.id, { onDelete: 'cascade' }),
});

export const paymentModes = pgTable('payment_modes', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  active: boolean('active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const expenseTypes = pgTable('expense_types', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  isInventoryPurchase: boolean('is_inventory_purchase').notNull().default(false),
  active: boolean('active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

// ── Bookings ───────────────────────────────────────────────────────────
export const bookings = pgTable('bookings', {
  id: uuid('id').primaryKey().defaultRandom(),
  clientId: uuid('client_id')
    .notNull()
    .references(() => clients.id, { onDelete: 'restrict' }),
  packageId: uuid('package_id')
    .notNull()
    .references(() => packages.id, { onDelete: 'restrict' }),
  // Resource for the double-booking exclusion constraint (added in the migration).
  staffId: uuid('staff_id').references(() => users.id, { onDelete: 'set null' }),
  startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
  endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
  status: bookingStatus('status').notNull().default('pending'),
  amountTotal: numeric('amount_total', { precision: 10, scale: 2 }).notNull().default('0'),
  // Combined amount collected across everything (package deposit + add-ons).
  amountPaid: numeric('amount_paid', { precision: 10, scale: 2 }).notNull().default('0'),
  paymentStatus: paymentStatus('payment_status').notNull().default('unpaid'),
  // Deposit / package payment mode.
  paymentModeId: uuid('payment_mode_id').references(() => paymentModes.id, {
    onDelete: 'set null',
  }),
  // Subset of amountPaid collected specifically for add-ons — tracked separately so
  // add-ons (often paid in cash at the studio shop) don't get muddled with the deposit.
  addonsAmountPaid: numeric('addons_amount_paid', { precision: 10, scale: 2 })
    .notNull()
    .default('0'),
  // Single payment mode covering all add-ons on this booking (not per-line).
  addonsPaymentModeId: uuid('addons_payment_mode_id').references(() => paymentModes.id, {
    onDelete: 'set null',
  }),
  // Mode of payment the client picked on `/book` (e.g. GCash, Cash). What they
  // said they'd use, not a payment: money is still recorded in `booking_payments`.
  preferredPaymentModeId: uuid('preferred_payment_mode_id').references(() => paymentModes.id, {
    onDelete: 'set null',
  }),
  notes: text('notes'),
  // Staff ticked "Walk-in" on the New Booking form: the client came to the
  // studio without booking ahead. Online bookings (`/book`) are never walk-ins.
  walkIn: boolean('walk_in').notNull().default(false),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  // Set on the *new* booking when it was created by rebooking an earlier one.
  // The original booking's status flips to 'rebooked' when this is set.
  rebookedFromId: uuid('rebooked_from_id').references((): AnyPgColumn => bookings.id, {
    onDelete: 'set null',
  }),
  // On a rebooked booking: the status the original had when it was rebooked
  // (pending, confirmed, no_show or cancelled), so no-show rebooks can be counted.
  rebookedFromStatus: text('rebooked_from_status'),
  // On a rebooked booking: the package money already paid on the original
  // booking(s). It isn't charged again and isn't new money here (the ledger
  // keeps it on the original), so the total is package price − this + add-ons.
  packageCredit: numeric('package_credit', { precision: 10, scale: 2 }).notNull().default('0'),
  ...timestamps,
});

// One row per payment taken on a booking, dated when it was collected, so
// daily income lands on the day the money came in (a deposit on the day it
// was paid, the balance on the session day). `bookings.amount_paid` /
// `addons_amount_paid` stay as running totals and always equal the sum of
// these rows per bucket. A negative amount is a correction (e.g. a typo
// fixed, or add-ons removed after they were paid).
export const bookingPayments = pgTable(
  'booking_payments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    bookingId: uuid('booking_id')
      .notNull()
      .references(() => bookings.id, { onDelete: 'cascade' }),
    bucket: paymentBucket('bucket').notNull(),
    amount: numeric('amount', { precision: 10, scale: 2 }).notNull(),
    paymentModeId: uuid('payment_mode_id').references(() => paymentModes.id, {
      onDelete: 'set null',
    }),
    paidAt: timestamp('paid_at', { withTimezone: true }).defaultNow().notNull(),
    recordedBy: uuid('recorded_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('booking_payments_booking_id_idx').on(t.bookingId),
    index('booking_payments_paid_at_idx').on(t.paidAt),
  ],
);

// GCash receipt a client uploaded with an online booking (`/book`). One per
// booking. The booking is created `pending` with nothing paid; the amount the
// client says they sent is only a claim until staff verify the receipt, which
// records the real payment through the ledger. Kept in its own table so the
// image (a compressed JPEG data URL, ~100–400 KB) never loads with booking lists.
export const bookingReceipts = pgTable('booking_receipts', {
  id: uuid('id').primaryKey().defaultRandom(),
  bookingId: uuid('booking_id')
    .notNull()
    .unique()
    .references(() => bookings.id, { onDelete: 'cascade' }),
  image: text('image').notNull(),
  claimedAmount: numeric('claimed_amount', { precision: 10, scale: 2 }).notNull(),
  verifiedAt: timestamp('verified_at', { withTimezone: true }),
  verifiedBy: uuid('verified_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const bookingAddons = pgTable('booking_addons', {
  id: uuid('id').primaryKey().defaultRandom(),
  bookingId: uuid('booking_id')
    .notNull()
    .references(() => bookings.id, { onDelete: 'cascade' }),
  addonId: uuid('addon_id')
    .notNull()
    .references(() => addons.id, { onDelete: 'restrict' }),
  qty: integer('qty').notNull().default(1),
  unitPrice: numeric('unit_price', { precision: 10, scale: 2 }).notNull().default('0'),
  /**
   * How this line was paid and how much of it (add-ons form, one method per line).
   * Null on lines saved before per-line payments: the page then spreads the
   * ledger's add-ons payments over the lines. The ledger stays the money record.
   */
  paymentModeId: uuid('payment_mode_id').references(() => paymentModes.id, {
    onDelete: 'set null',
  }),
  amountPaid: numeric('amount_paid', { precision: 10, scale: 2 }),
});

export const bookingItems = pgTable('booking_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  bookingId: uuid('booking_id')
    .notNull()
    .references(() => bookings.id, { onDelete: 'cascade' }),
  itemId: uuid('item_id')
    .notNull()
    .references(() => inventoryItems.id, { onDelete: 'restrict' }),
  qty: integer('qty').notNull().default(1),
});

// ── Finance ────────────────────────────────────────────────────────────
export const expenses = pgTable('expenses', {
  id: uuid('id').primaryKey().defaultRandom(),
  expenseTypeId: uuid('expense_type_id')
    .notNull()
    .references(() => expenseTypes.id, { onDelete: 'restrict' }),
  amount: numeric('amount', { precision: 10, scale: 2 }).notNull().default('0'),
  paymentModeId: uuid('payment_mode_id').references(() => paymentModes.id, {
    onDelete: 'set null',
  }),
  spentOn: date('spent_on').notNull(),
  description: text('description'),
  // Set on inventory-purchase expenses; pairs with qty to restock.
  inventoryItemId: uuid('inventory_item_id').references(() => inventoryItems.id, {
    onDelete: 'set null',
  }),
  qty: integer('qty'),
  recordedBy: uuid('recorded_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const stockLedger = pgTable('stock_ledger', {
  id: uuid('id').primaryKey().defaultRandom(),
  itemId: uuid('item_id')
    .notNull()
    .references(() => inventoryItems.id, { onDelete: 'cascade' }),
  delta: integer('delta').notNull(),
  type: stockLedgerType('type').notNull(),
  bookingId: uuid('booking_id').references(() => bookings.id, { onDelete: 'set null' }),
  expenseId: uuid('expense_id').references(() => expenses.id, { onDelete: 'set null' }),
  staffId: uuid('staff_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

// ── Cash Flow ─────────────────────────────────────────────────────────
// One report per staff per day — their EOD cash count.
// Physical cash counted in the studio at the start of each month — the
// base the owners audit that month against. One row per month; `month` is
// always the 1st of the month (PH calendar). Set by an admin on the Audit page.
export const monthlyOpeningCash = pgTable('monthly_opening_cash', {
  id: uuid('id').primaryKey().defaultRandom(),
  month: date('month').notNull().unique(),
  amount: numeric('amount', { precision: 10, scale: 2 }).notNull(),
  notes: text('notes'),
  setBy: uuid('set_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .defaultNow()
    .notNull()
    .$onUpdate(() => new Date()),
});

export const cashReports = pgTable('cash_reports', {
  id: uuid('id').primaryKey().defaultRandom(),
  date: date('date').notNull(),
  staffId: uuid('staff_id')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  amountReported: numeric('amount_reported', { precision: 10, scale: 2 }).notNull(),
  notes: text('notes'),
  // Admin correction after auditing with the staff (Audit → day → Edit EOD).
  // `originalAmount` keeps what staff first reported (null when an admin filed
  // the day's EOD because staff never did); it is never overwritten by later edits.
  // Once `editedBy` is set, staff can no longer resubmit that day's report.
  originalAmount: numeric('original_amount', { precision: 10, scale: 2 }),
  editedBy: uuid('edited_by').references(() => users.id, { onDelete: 'set null' }),
  editedAt: timestamp('edited_at', { withTimezone: true }),
  editReason: text('edit_reason'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .defaultNow()
    .notNull()
    .$onUpdate(() => new Date()),
});

// Cash leaving the studio (bank deposit, owner withdrawal, etc.) — admin only.
export const cashWithdrawals = pgTable('cash_withdrawals', {
  id: uuid('id').primaryKey().defaultRandom(),
  date: date('date').notNull(),
  amount: numeric('amount', { precision: 10, scale: 2 }).notNull(),
  withdrawnBy: uuid('withdrawn_by').references(() => users.id, { onDelete: 'set null' }),
  reason: text('reason').notNull(),
  notes: text('notes'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

// Cash coming in — manually logged by whoever collected it. Fully decoupled
// from `bookings.amount_paid`; this table is the source of truth for cash flow.
export const cashIncome = pgTable('cash_income', {
  id: uuid('id').primaryKey().defaultRandom(),
  date: date('date').notNull(),
  amount: numeric('amount', { precision: 10, scale: 2 }).notNull(),
  source: text('source').notNull(),
  recordedBy: uuid('recorded_by')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  notes: text('notes'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

// Staff cash advances (loans) and their repayments, one ledger signed by
// `type`. A staff member's outstanding balance = sum(advance) - sum(repayment).
// Admin only.
export const cashAdvances = pgTable('cash_advances', {
  id: uuid('id').primaryKey().defaultRandom(),
  date: date('date').notNull(),
  staffId: uuid('staff_id')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  type: cashAdvanceType('type').notNull(),
  amount: numeric('amount', { precision: 10, scale: 2 }).notNull(),
  reason: text('reason'),
  recordedBy: uuid('recorded_by').references(() => users.id, { onDelete: 'set null' }),
  notes: text('notes'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

// Staff requests to change a Cash Flow entry they already saved (EOD report,
// income, withdrawal). The entry keeps its saved value until an admin approves;
// `old_values`/`new_values` hold the editable fields as they were and as asked.
// Admins edit entries directly (logged), so they never create rows here.
// At most one pending request per entry: a new one supersedes the old.
export const cashEditRequests = pgTable(
  'cash_edit_requests',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    entityType: cashEditEntity('entity_type').notNull(),
    // Polymorphic (one of three tables), so no FK.
    entityId: uuid('entity_id').notNull(),
    requestedBy: uuid('requested_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    reason: text('reason').notNull(),
    oldValues: jsonb('old_values').$type<Record<string, string | null>>().notNull(),
    newValues: jsonb('new_values').$type<Record<string, string | null>>().notNull(),
    status: cashEditStatus('status').notNull().default('pending'),
    reviewedBy: uuid('reviewed_by').references(() => users.id, { onDelete: 'set null' }),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    reviewNote: text('review_note'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('cash_edit_requests_entity_idx').on(t.entityType, t.entityId),
    uniqueIndex('cash_edit_requests_one_pending_idx')
      .on(t.entityType, t.entityId)
      .where(sql`${t.status} = 'pending'`),
  ],
);

// One submitted Daily Closing per business day (PH calendar date). `snapshot`
// freezes what was submitted (totals, EOD count, expected cash, checks), so a
// later approved edit never rewrites a closed day; the live figures are
// compared against it on screen. Every submit/review is also in the activity log.
export const dailyClosings = pgTable('daily_closings', {
  id: uuid('id').primaryKey().defaultRandom(),
  date: date('date').notNull().unique(),
  status: dailyClosingStatus('status').notNull(),
  autoApproved: boolean('auto_approved').notNull().default(false),
  snapshot: jsonb('snapshot').$type<Record<string, unknown>>().notNull(),
  submittedBy: uuid('submitted_by')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  submittedAt: timestamp('submitted_at', { withTimezone: true }).notNull(),
  submitNote: text('submit_note'),
  reviewedBy: uuid('reviewed_by').references(() => users.id, { onDelete: 'set null' }),
  reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
  reviewNote: text('review_note'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .defaultNow()
    .notNull()
    .$onUpdate(() => new Date()),
});

// ── Auth tokens ───────────────────────────────────────────────────────
export const passwordResetTokens = pgTable('password_reset_tokens', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  token: text('token').notNull().unique(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  usedAt: timestamp('used_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

// ── Audit ──────────────────────────────────────────────────────────────
export const activityLog = pgTable('activity_log', {
  id: uuid('id').primaryKey().defaultRandom(),
  actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
  action: text('action').notNull(),
  entityType: text('entity_type').notNull(),
  entityId: text('entity_id'),
  summary: jsonb('summary'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

/**
 * Global store settings — always a single row (upsert on save).
 * open_time / close_time stored as "HH:MM" (24h, local studio time).
 */
export const storeSettings = pgTable('store_settings', {
  id: uuid('id').primaryKey().defaultRandom(),
  studioName: text('studio_name').notNull().default('My Studio'),
  logoUrl: text('logo_url'), // base64 data URL or remote URL
  openTime: text('open_time').notNull().default('09:00'),
  closeTime: text('close_time').notNull().default('18:00'),
  // A real cash count as of a specific date, so "Cash in studio" is anchored
  // to something true instead of assuming ₱0 at the start of time. Cash
  // flow math only sums cash_income/expenses/withdrawals on or after this
  // date, then adds this amount on top.
  openingBalance: numeric('opening_balance', { precision: 10, scale: 2 }).notNull().default('0'),
  openingBalanceDate: date('opening_balance_date'),
  // Public booking form at /book. Off until the owner turns it on.
  onlineBookingEnabled: boolean('online_booking_enabled').notNull().default(false),
  // Daily Closing: a cash variance (EOD count − expected drawer cash) up to this
  // many pesos either way still auto-approves. 0 = any variance needs an admin.
  closingVarianceTolerance: numeric('closing_variance_tolerance', { precision: 10, scale: 2 })
    .notNull()
    .default('0'),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .defaultNow()
    .notNull()
    .$onUpdate(() => new Date()),
});

export type StoreSettings = typeof storeSettings.$inferSelect;

// ── Employees ──────────────────────────────────────────────────────────
// One-to-one extension of users for staff HR/salary info.
export const employeeProfiles = pgTable('employee_profiles', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id')
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: 'cascade' }),
  firstName: text('first_name'),
  lastName: text('last_name'),
  photo: text('photo'), // base64 data URL or remote URL
  position: text('position'),
  details: text('details'), // general info visible to all
  salary: numeric('salary', { precision: 10, scale: 2 }),
  salaryType: salaryType('salary_type').default('monthly'),
  hireDate: date('hire_date'),
  notes: text('notes'), // admin-only internal notes
  ...timestamps,
});

// ── Daily duty ─────────────────────────────────────────────────────────
// Who is on duty for a given day. Staff adds self; admin can update.
export const dailyDuty = pgTable(
  'daily_duty',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    date: date('date').notNull(),
    notes: text('notes'),
    updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [unique('uq_duty_user_date').on(t.userId, t.date)],
);

export type EmployeeProfile = typeof employeeProfiles.$inferSelect;
export type NewEmployeeProfile = typeof employeeProfiles.$inferInsert;
export type DailyDuty = typeof dailyDuty.$inferSelect;
export type NewDailyDuty = typeof dailyDuty.$inferInsert;

// ── Relations (query builder) ──────────────────────────────────────────
export const rolesRelations = relations(roles, ({ many }) => ({
  assignedUsers: many(users),
  permissions: many(rolePermissions),
}));

export const rolePermissionsRelations = relations(rolePermissions, ({ one }) => ({
  role: one(roles, { fields: [rolePermissions.roleId], references: [roles.id] }),
}));

export const usersRelations = relations(users, ({ one, many }) => ({
  assignedRole: one(roles, { fields: [users.roleId], references: [roles.id] }),
  bookingsCreated: many(bookings),
  permissions: many(userPermissions),
}));

export const userPermissionsRelations = relations(userPermissions, ({ one }) => ({
  user: one(users, { fields: [userPermissions.userId], references: [users.id] }),
}));

export const clientsRelations = relations(clients, ({ one, many }) => ({
  user: one(users, { fields: [clients.userId], references: [users.id] }),
  bookings: many(bookings),
}));

export const bookingsRelations = relations(bookings, ({ one, many }) => ({
  client: one(clients, { fields: [bookings.clientId], references: [clients.id] }),
  package: one(packages, { fields: [bookings.packageId], references: [packages.id] }),
  staff: one(users, { fields: [bookings.staffId], references: [users.id] }),
  paymentMode: one(paymentModes, {
    fields: [bookings.paymentModeId],
    references: [paymentModes.id],
  }),
  addonsPaymentMode: one(paymentModes, {
    fields: [bookings.addonsPaymentModeId],
    references: [paymentModes.id],
  }),
  addons: many(bookingAddons),
  items: many(bookingItems),
  // Self-reference for rebooking: this booking's origin (if it was created by rebooking).
  rebookedFrom: one(bookings, {
    fields: [bookings.rebookedFromId],
    references: [bookings.id],
    relationName: 'rebooking',
  }),
  // The booking(s) created by rebooking *this* one (in practice at most one).
  rebookings: many(bookings, { relationName: 'rebooking' }),
}));

export const bookingAddonsRelations = relations(bookingAddons, ({ one }) => ({
  booking: one(bookings, { fields: [bookingAddons.bookingId], references: [bookings.id] }),
  addon: one(addons, { fields: [bookingAddons.addonId], references: [addons.id] }),
}));

export const bookingItemsRelations = relations(bookingItems, ({ one }) => ({
  booking: one(bookings, { fields: [bookingItems.bookingId], references: [bookings.id] }),
  item: one(inventoryItems, { fields: [bookingItems.itemId], references: [inventoryItems.id] }),
}));

export const packageItemsRelations = relations(packageItems, ({ one }) => ({
  package: one(packages, { fields: [packageItems.packageId], references: [packages.id] }),
  item: one(inventoryItems, { fields: [packageItems.itemId], references: [inventoryItems.id] }),
}));

export const packagesRelations = relations(packages, ({ many }) => ({
  items: many(packageItems),
  addons: many(packageAddons),
  customAddons: many(addons),
}));

export const addonsRelations = relations(addons, ({ one, many }) => ({
  package: one(packages, { fields: [addons.packageId], references: [packages.id] }),
  packageLinks: many(packageAddons),
}));

export const packageAddonsRelations = relations(packageAddons, ({ one }) => ({
  package: one(packages, { fields: [packageAddons.packageId], references: [packages.id] }),
  addon: one(addons, { fields: [packageAddons.addonId], references: [addons.id] }),
}));

export const cashReportsRelations = relations(cashReports, ({ one }) => ({
  staff: one(users, { fields: [cashReports.staffId], references: [users.id] }),
}));

export const cashWithdrawalsRelations = relations(cashWithdrawals, ({ one }) => ({
  withdrawnByUser: one(users, { fields: [cashWithdrawals.withdrawnBy], references: [users.id] }),
}));

export const cashIncomeRelations = relations(cashIncome, ({ one }) => ({
  recordedByUser: one(users, { fields: [cashIncome.recordedBy], references: [users.id] }),
}));

export const cashAdvancesRelations = relations(cashAdvances, ({ one }) => ({
  staff: one(users, { fields: [cashAdvances.staffId], references: [users.id] }),
  recordedByUser: one(users, { fields: [cashAdvances.recordedBy], references: [users.id] }),
}));

export const employeeProfilesRelations = relations(employeeProfiles, ({ one }) => ({
  user: one(users, { fields: [employeeProfiles.userId], references: [users.id] }),
}));

export const dailyDutyRelations = relations(dailyDuty, ({ one }) => ({
  user: one(users, { fields: [dailyDuty.userId], references: [users.id] }),
  updatedByUser: one(users, { fields: [dailyDuty.updatedBy], references: [users.id] }),
}));

// ── Inferred types ─────────────────────────────────────────────────────
export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type UserPermission = typeof userPermissions.$inferSelect;
export type Booking = typeof bookings.$inferSelect;
export type NewBooking = typeof bookings.$inferInsert;
export type Client = typeof clients.$inferSelect;
export type InventoryItem = typeof inventoryItems.$inferSelect;
export type Package = typeof packages.$inferSelect;
export type NewPackage = typeof packages.$inferInsert;
export type PackageItem = typeof packageItems.$inferSelect;
export type NewPackageItem = typeof packageItems.$inferInsert;
export type Addon = typeof addons.$inferSelect;
export type NewAddon = typeof addons.$inferInsert;
export type PackageAddon = typeof packageAddons.$inferSelect;
export type NewPackageAddon = typeof packageAddons.$inferInsert;

// Module list for permissions (matches moduleSlug enum)
export const ALL_MODULES = [
  'dashboard',
  'bookings',
  'inventory',
  'packages',
  'addons',
  'payment_modes',
  'expense_types',
  'expenses',
  'cashflow',
  'settings',
  'activity_log',
  'employees',
  'duty',
  'audit',
] as const;

export const MODULE_LABELS: Record<(typeof ALL_MODULES)[number], string> = {
  dashboard: '📊 Dashboard',
  bookings: '📅 Bookings',
  inventory: '📦 Inventory',
  packages: '🎁 Packages',
  addons: '⭐ Add-ons',
  payment_modes: '💳 Payment Modes',
  expense_types: '🏷️ Expense Types',
  expenses: '💰 Expenses',
  cashflow: '💵 Cash Flow',
  settings: '⚙️ Settings',
  activity_log: '📋 Activity Log',
  employees: '👥 Employees',
  duty: '🗓️ Duty',
  audit: '🧾 Audit',
};

export type CashReport = typeof cashReports.$inferSelect;
export type NewCashReport = typeof cashReports.$inferInsert;
export type CashWithdrawal = typeof cashWithdrawals.$inferSelect;
export type CashIncome = typeof cashIncome.$inferSelect;
export type NewCashIncome = typeof cashIncome.$inferInsert;
export type CashAdvance = typeof cashAdvances.$inferSelect;
export type NewCashAdvance = typeof cashAdvances.$inferInsert;

export type Role = typeof roles.$inferSelect;
export type NewRole = typeof roles.$inferInsert;
export type RolePermission = typeof rolePermissions.$inferSelect;
