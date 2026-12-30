import { and, asc, eq } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { auth } from '@/auth';
import { db } from '@/db';
import {
  addons,
  bookingAddons,
  bookingItems,
  bookingReceipts,
  bookings,
  cashEditRequests,
  clients,
  inventoryItems,
  packages,
  paymentModes,
  users,
} from '@/db/schema';
import { allocateLines } from '@/lib/addon-payments';
import { loadBookingPayments } from '@/lib/booking-payments';
import {
  canEditBookingAddons,
  canEditBookingItems,
  durationLabel,
  isRebookable,
  usesStudioTime,
} from '@/lib/booking-rules';
import { paidByLabel } from '@/lib/payment-methods';
import { requireModule } from '@/lib/permissions';
import { addonUnitPrice, overpaidAmount, packageDue } from '@/lib/pricing';
import { fmtPhDate, fmtPhDateTime, fmtPhTime, PH_TIMEZONE, phDateStr } from '@/lib/timezone';
import AddonsPanel from '../_components/AddonsPanel';
import AdvanceIcon from '../_components/AdvanceIcon';
import { ChangeMethodDrawer } from '../_components/ChangeMethodDrawer';
import DeleteBookingButton from '../_components/DeleteBookingButton';
import NotesForm from '../_components/NotesForm';
import PackageEditor from '../_components/PackageEditor';
import RecordPaymentForm from '../_components/RecordPaymentForm';
import StatusBadge from '../_components/StatusBadge';
import StatusTransitionButton from '../_components/StatusTransitionButton';
import VerifyReceiptForm from '../_components/VerifyReceiptForm';
import {
  changePaymentMethods,
  saveAddonLines,
  updateBookingPayment,
  verifyOnlineBooking,
} from '../actions';

const addonsPaymentModes = alias(paymentModes, 'addons_payment_modes');
const preferredPaymentModes = alias(paymentModes, 'preferred_payment_modes');

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return { title: `Booking ${id.slice(0, 8)}` };
}

export default async function BookingDetailPage({ params }: { params: Promise<{ id: string }> }) {
  await requireModule('bookings');
  const session = await auth();
  const isAdmin = session?.user?.role === 'admin';
  const { id } = await params;

  const [booking] = await db
    .select({
      id: bookings.id,
      packageId: bookings.packageId,
      status: bookings.status,
      startsAt: bookings.startsAt,
      endsAt: bookings.endsAt,
      amountTotal: bookings.amountTotal,
      amountPaid: bookings.amountPaid,
      paymentStatus: bookings.paymentStatus,
      addonsAmountPaid: bookings.addonsAmountPaid,
      notes: bookings.notes,
      walkIn: bookings.walkIn,
      createdAt: bookings.createdAt,
      rebookedFromId: bookings.rebookedFromId,
      rebookedFromStatus: bookings.rebookedFromStatus,
      packageCredit: bookings.packageCredit,
      client: { id: clients.id, name: clients.name, phone: clients.phone, email: clients.email },
      package: {
        id: packages.id,
        name: packages.name,
        price: packages.price,
        durationMin: packages.durationMin,
      },
      paymentMode: { id: paymentModes.id, name: paymentModes.name },
      addonsPaymentMode: { id: addonsPaymentModes.id, name: addonsPaymentModes.name },
      preferredPaymentMode: { id: preferredPaymentModes.id, name: preferredPaymentModes.name },
    })
    .from(bookings)
    .leftJoin(clients, eq(bookings.clientId, clients.id))
    .leftJoin(packages, eq(bookings.packageId, packages.id))
    .leftJoin(paymentModes, eq(bookings.paymentModeId, paymentModes.id))
    .leftJoin(addonsPaymentModes, eq(bookings.addonsPaymentModeId, addonsPaymentModes.id))
    .leftJoin(preferredPaymentModes, eq(bookings.preferredPaymentModeId, preferredPaymentModes.id))
    .where(eq(bookings.id, id))
    .limit(1);

  if (!booking) notFound();

  const canRebook = isRebookable(booking.status);
  // Admins can still change the package on a completed booking.
  const canEditItems = canEditBookingItems(booking.status, session?.user?.role);
  // Add-ons stay editable on completed bookings for everyone (bought at the shop after the session).
  const canEditAddons = canEditBookingAddons(booking.status);

  // Everything below depends only on the booking id, so fetch it in one parallel batch
  // instead of one query after another (each sequential query is a full DB round trip).
  const [
    [rebookedInto],
    [rebookedFrom],
    allPaymentModes,
    payments,
    addonRows,
    _itemRows,
    allAddons,
    allActivePackages,
    [receipt],
    [pendingCorrection],
  ] = await Promise.all([
    booking.status === 'rebooked'
      ? db
          .select({ id: bookings.id, startsAt: bookings.startsAt, createdAt: bookings.createdAt })
          .from(bookings)
          .where(eq(bookings.rebookedFromId, id))
          .limit(1)
      : Promise.resolve([] as { id: string; startsAt: Date; createdAt: Date }[]),
    booking.rebookedFromId
      ? db
          .select({ id: bookings.id, startsAt: bookings.startsAt })
          .from(bookings)
          .where(eq(bookings.id, booking.rebookedFromId))
          .limit(1)
      : Promise.resolve([] as { id: string; startsAt: Date }[]),
    // All active payment modes for the record-payment form
    db
      .select({ id: paymentModes.id, name: paymentModes.name })
      .from(paymentModes)
      .where(eq(paymentModes.active, true)),
    loadBookingPayments(id),
    // Booking add-ons
    db
      .select({
        id: bookingAddons.id,
        addonId: bookingAddons.addonId,
        qty: bookingAddons.qty,
        unitPrice: bookingAddons.unitPrice,
        paymentModeId: bookingAddons.paymentModeId,
        amountPaid: bookingAddons.amountPaid,
        addon: { id: addons.id, name: addons.name },
      })
      .from(bookingAddons)
      .leftJoin(addons, eq(bookingAddons.addonId, addons.id))
      .where(eq(bookingAddons.bookingId, id))
      // Same order as saveAddonLines, which spreads the ledger the same way.
      .orderBy(asc(bookingAddons.id)),
    // Booking items
    db
      .select({
        id: bookingItems.id,
        qty: bookingItems.qty,
        item: { id: inventoryItems.id, name: inventoryItems.name },
      })
      .from(bookingItems)
      .leftJoin(inventoryItems, eq(bookingItems.itemId, inventoryItems.id))
      .where(eq(bookingItems.bookingId, id)),
    // Every active add-on the studio offers (the add-ons picker isn't package-scoped)
    db
      .select({
        id: addons.id,
        name: addons.name,
        price: addons.price,
        pricePercent: addons.pricePercent,
      })
      .from(addons)
      .where(eq(addons.active, true))
      .orderBy(asc(addons.name)),
    // All active packages for the package editor
    db
      .select({ id: packages.id, name: packages.name, price: packages.price })
      .from(packages)
      .where(eq(packages.active, true))
      .orderBy(asc(packages.name)),
    // GCash receipt, if this booking came from the online form
    db
      .select({
        claimedAmount: bookingReceipts.claimedAmount,
        createdAt: bookingReceipts.createdAt,
        verifiedAt: bookingReceipts.verifiedAt,
        verifiedBy: users.name,
      })
      .from(bookingReceipts)
      .leftJoin(users, eq(bookingReceipts.verifiedBy, users.id))
      .where(eq(bookingReceipts.bookingId, id))
      .limit(1),
    // A payment correction waiting in Finance → Approvals (one at most).
    db
      .select({
        reason: cashEditRequests.reason,
        createdAt: cashEditRequests.createdAt,
        requester: users.name,
      })
      .from(cashEditRequests)
      .innerJoin(users, eq(cashEditRequests.requestedBy, users.id))
      .where(
        and(
          eq(cashEditRequests.entityType, 'booking_payment'),
          eq(cashEditRequests.entityId, id),
          eq(cashEditRequests.status, 'pending'),
        ),
      )
      .limit(1),
  ]);
  const needsVerification = Boolean(receipt && !receipt.verifiedAt);

  const fmt = fmtPhDateTime;

  const fmtMoney = (v: string) =>
    `₱${parseFloat(v).toLocaleString('en-PH', { minimumFractionDigits: 2 })}`;

  const paidSoFar = parseFloat(booking.amountPaid);
  const balanceDue = parseFloat(booking.amountTotal) - paidSoFar;
  const overpaid = overpaidAmount(parseFloat(booking.amountTotal), parseFloat(booking.amountPaid));

  // Split the combined total/paid into package (deposit) and add-ons buckets —
  // shown as separate cards so a shop-counter add-ons payment doesn't get
  // muddled with the deposit.
  const packageTotal = parseFloat(booking.package?.price ?? '0');
  const addonsAmountPaidNum = parseFloat(booking.addonsAmountPaid);
  const packageAmountPaid = parseFloat(booking.amountPaid) - addonsAmountPaidNum;
  // Package money paid on the booking this one was rebooked from (not new money here).
  const packageCredit = parseFloat(booking.packageCredit);
  const packageDueHere = packageDue(packageTotal, packageCredit);
  const packageBalance = packageDueHere - packageAmountPaid;
  // Each add-on line's method and amount paid, kept consistent with the ledger.
  const addonPaid = allocateLines(
    addonRows.map((r) => ({
      total: parseFloat(r.unitPrice) * r.qty,
      modeId: r.paymentModeId,
      paid: r.amountPaid === null ? null : parseFloat(r.amountPaid),
    })),
    payments
      .filter((p) => p.bucket === 'addons')
      .map((p) => ({ modeId: p.modeId, amount: p.amount })),
  );
  const addonsTotal = addonRows.reduce((sum, r) => sum + parseFloat(r.unitPrice) * r.qty, 0);
  const addonsBalance = addonsTotal - addonsAmountPaidNum;

  // Advance booking: first paid (or, if nothing is paid yet, booked) on an
  // earlier day than the shoot. Unlike isAdvanceBooking(), this doesn't
  // depend on today, so it still shows after the shoot.
  const firstPaidAt = payments.find((p) => p.amount > 0)?.paidAt ?? null;
  const packagePaidBy =
    paidByLabel(payments.filter((p) => p.bucket === 'package')) ??
    booking.paymentMode?.name ??
    null;
  const advanceFrom = firstPaidAt ?? booking.createdAt;
  const isAdvance = phDateStr(advanceFrom) < phDateStr(booking.startsAt);

  return (
    <div className="px-4 pb-8">
      {/* Breadcrumb — normal flow, not pinned */}
      <div className="flex items-center gap-2 pt-4 text-sm text-zinc-500">
        <Link href="/admin/bookings" className="hover:text-zinc-700 dark:hover:text-zinc-300">
          Bookings
        </Link>
        <span>/</span>
        <span className="font-mono text-zinc-900 dark:text-zinc-100">{id.slice(0, 8)}</span>
      </div>

      {/* Lineage — small print, scrolls away normally */}
      <div className="mt-2 mb-4">
        {rebookedFrom && (
          <p className="mt-2 text-xs text-zinc-500">
            Rebooked from{' '}
            <Link
              href={`/admin/bookings/${rebookedFrom.id}`}
              className="underline underline-offset-2 hover:text-zinc-700 dark:hover:text-zinc-300"
            >
              {rebookedFrom.id.slice(0, 8)}
            </Link>
          </p>
        )}
        {rebookedInto && (
          <p className="mt-2 text-xs text-zinc-500">
            Rebooked into{' '}
            <Link
              href={`/admin/bookings/${rebookedInto.id}`}
              className="underline underline-offset-2 hover:text-zinc-700 dark:hover:text-zinc-300"
            >
              {rebookedInto.id.slice(0, 8)}
            </Link>
          </p>
        )}
      </div>

      {/* Sticky action bar. Status, client and total/balance live in Booking details. */}
      <div className="sticky top-12 z-30 -mx-4 border-b border-zinc-200 bg-white px-4 py-3 shadow-sm dark:border-zinc-800 dark:bg-zinc-950">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-200 bg-zinc-50/60 p-2 dark:border-zinc-800 dark:bg-zinc-900/40">
          <div className="flex flex-wrap items-center gap-2">
            <StatusTransitionButton
              bookingId={id}
              currentStatus={booking.status}
              balanceDue={balanceDue}
              hideConfirm={needsVerification}
            />
            {canRebook && (
              <Link
                href={`/admin/bookings/${id}/rebook`}
                className="rounded-md border border-zinc-200 px-3 py-1.5 text-sm font-medium text-zinc-700 transition-colors hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
              >
                Rebook
              </Link>
            )}
          </div>
          {isAdmin && (
            <DeleteBookingButton bookingId={id} clientName={booking.client?.name ?? ''} />
          )}
        </div>
      </div>

      {receipt && (
        <section
          id="gcash-receipt"
          className={`mt-8 rounded-xl border p-4 ${
            needsVerification
              ? 'border-amber-300 bg-amber-50/60 dark:border-amber-800 dark:bg-amber-950/20'
              : 'border-zinc-200 dark:border-zinc-800'
          }`}
        >
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              Online booking · GCash receipt
            </h2>
            {needsVerification ? (
              <span className="rounded-full bg-amber-500 px-2.5 py-0.5 text-xs font-semibold text-white">
                To verify
              </span>
            ) : (
              <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 ring-1 ring-inset ring-emerald-200 dark:bg-emerald-950/30 dark:text-emerald-400 dark:ring-emerald-800">
                Verified{receipt.verifiedBy ? ` by ${receipt.verifiedBy}` : ''}
                {receipt.verifiedAt ? ` · ${fmt.format(receipt.verifiedAt)}` : ''}
              </span>
            )}
          </div>
          <div className="flex flex-col gap-4 sm:flex-row">
            <a
              href={`/admin/bookings/${id}/receipt`}
              target="_blank"
              rel="noopener"
              className="shrink-0 self-start"
              title="Open full size"
            >
              {/* biome-ignore lint/performance/noImgElement: auth-gated receipt image, not optimizable */}
              <img
                src={`/admin/bookings/${id}/receipt`}
                alt="GCash receipt uploaded by the client"
                className="max-h-80 w-auto max-w-full rounded-md border border-zinc-200 bg-white object-contain sm:max-w-56 dark:border-zinc-700"
              />
            </a>
            <div className="min-w-0 flex-1">
              <dl className="mb-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
                <dt className="text-zinc-500">Client says they sent</dt>
                <dd className="font-semibold text-zinc-900 dark:text-zinc-100">
                  {fmtMoney(receipt.claimedAmount)}
                </dd>
                <dt className="text-zinc-500">Sent</dt>
                <dd className="text-zinc-800 dark:text-zinc-200">
                  {fmt.format(receipt.createdAt)}
                </dd>
              </dl>
              {needsVerification && booking.status === 'pending' && (
                <>
                  <VerifyReceiptForm
                    claimedAmount={receipt.claimedAmount}
                    sentOn={phDateStr(receipt.createdAt)}
                    paymentModes={allPaymentModes}
                    action={async (formData: FormData) => {
                      'use server';
                      return verifyOnlineBooking(id, formData);
                    }}
                  />
                  <p className="mt-3 text-xs text-zinc-500">
                    Receipt doesn’t match a real GCash payment? Cancel the booking to free the slot.
                  </p>
                </>
              )}
              {needsVerification && booking.status !== 'pending' && (
                <p className="text-sm text-zinc-500">
                  Not verified. The booking is {booking.status}.
                </p>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Package + add-ons payment — bento tiles, side by side, tinted to tell the
          two money buckets apart at a glance. */}
      <div className="mt-8 mb-8 grid gap-4 md:grid-cols-2">
        {/* Package / deposit payment */}
        <section
          id="package-payment"
          className="scroll-mt-[11rem] rounded-xl border border-violet-200/60 bg-violet-50/50 p-4 dark:border-violet-900/40 dark:bg-violet-950/10"
        >
          <h2 className="mb-2 text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            Booking details
          </h2>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <StatusBadge status={booking.status} />
            <h1 className="flex min-w-0 items-center gap-1.5 text-base font-semibold text-zinc-900 dark:text-zinc-100">
              {isAdvance && (
                <AdvanceIcon
                  label={`Advance booking: shoot ${fmtShortDay.format(booking.startsAt)}`}
                />
              )}
              <span className="truncate">{booking.client?.name ?? '—'}</span>
            </h1>
            {booking.walkIn && (
              <span className="shrink-0 rounded-full bg-yellow-300 px-2 py-0.5 text-[10px] font-semibold text-black">
                Walk-in
              </span>
            )}
            <span className="ml-auto flex flex-wrap items-center gap-1.5">
              <span className="whitespace-nowrap rounded-full bg-zinc-900 px-3 py-1 text-sm font-bold text-white dark:bg-zinc-100 dark:text-zinc-900">
                <span className="mr-1 text-[10px] font-medium tracking-wide text-zinc-300 uppercase dark:text-zinc-600">
                  Total
                </span>
                {fmtMoney(booking.amountTotal)}
              </span>
              {paidSoFar >= 0.01 && balanceDue >= 0.01 && (
                <span className="whitespace-nowrap rounded-full bg-emerald-600 px-3 py-1 text-sm font-bold text-white dark:bg-emerald-500">
                  <span className="mr-1 text-[10px] font-medium tracking-wide text-emerald-100 uppercase">
                    Paid
                  </span>
                  {fmtMoney(String(paidSoFar))}
                </span>
              )}
              {balanceDue >= 0.01 && (
                <span className="whitespace-nowrap rounded-full bg-orange-600 px-3 py-1 text-sm font-bold text-white dark:bg-orange-500">
                  <span className="mr-1 text-[10px] font-medium tracking-wide text-orange-100 uppercase">
                    Balance
                  </span>
                  {fmtMoney(String(balanceDue))}
                </span>
              )}
              {overpaid > 0 && (
                <span
                  title="More was collected than the booking total. See the notes for why."
                  className="whitespace-nowrap rounded-full bg-amber-500 px-3 py-1 text-sm font-bold text-white dark:bg-amber-500"
                >
                  <span className="mr-1 text-[10px] font-medium tracking-wide text-amber-100 uppercase">
                    Overpaid
                  </span>
                  {fmtMoney(String(overpaid))}
                </span>
              )}
            </span>
          </div>
          {isAdvance && (
            <div className="mb-3 flex flex-wrap items-center gap-1.5 text-xs">
              <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 font-medium text-emerald-700 ring-1 ring-inset ring-emerald-200 dark:bg-emerald-950/30 dark:text-emerald-400 dark:ring-emerald-800">
                {firstPaidAt ? 'Paid' : 'Booked'} {fmtShortDay.format(advanceFrom)}
                {!firstPaidAt && ' · not paid yet'}
              </span>
              <span className="rounded-full bg-violet-50 px-2.5 py-0.5 font-medium text-violet-700 ring-1 ring-inset ring-violet-200 dark:bg-violet-950/30 dark:text-violet-300 dark:ring-violet-800">
                Shoot {fmtShortDay.format(booking.startsAt)}
              </span>
            </div>
          )}
          <PackageEditor
            bookingId={id}
            currentPackageId={booking.packageId}
            packageName={booking.package?.name ?? '—'}
            canEdit={canEditItems}
            packages={allActivePackages}
          />
          <dl className="mt-2 mb-3 grid grid-cols-2 gap-x-4 gap-y-2.5 text-sm">
            <Detail icon="calendar" label="Booking date">
              {fmtPhDate.format(booking.startsAt)}
            </Detail>
            <Detail icon="duration" label={`${booking.package?.name ?? 'Package'} duration`}>
              {durationLabel(booking.package?.durationMin ?? 0)}
            </Detail>
            {usesStudioTime(booking.package?.durationMin ?? 0) ? (
              <>
                <Detail icon="start" label="Shoot starts">
                  {fmtPhTime.format(booking.startsAt)}
                </Detail>
                <Detail icon="end" label="Shoot ends">
                  {fmtPhTime.format(booking.endsAt)}
                </Detail>
              </>
            ) : (
              <Detail icon="start" label="Visit time">
                {fmtPhTime.format(booking.startsAt)}
              </Detail>
            )}
            {booking.preferredPaymentMode?.name && (
              <Detail icon="payment" label="Mode of payment">
                {booking.preferredPaymentMode.name}
                <span className="ml-1.5 text-xs font-normal text-zinc-400">chosen online</span>
              </Detail>
            )}
            {rebookedFrom && (
              <>
                <Detail icon="calendar" label="Original date">
                  <Link
                    href={`/admin/bookings/${rebookedFrom.id}`}
                    className="underline underline-offset-2"
                  >
                    {fmt.format(rebookedFrom.startsAt)}
                  </Link>
                  {booking.rebookedFromStatus && (
                    <span className="ml-1.5 text-xs font-normal text-zinc-400">
                      was{' '}
                      {REBOOKED_FROM_LABEL[booking.rebookedFromStatus] ??
                        booking.rebookedFromStatus}
                    </span>
                  )}
                </Detail>
                <Detail icon="created" label="Rebooked on">
                  {fmt.format(booking.createdAt)}
                </Detail>
              </>
            )}
            {rebookedInto && (
              <>
                <Detail icon="calendar" label="Rebooked to">
                  <Link
                    href={`/admin/bookings/${rebookedInto.id}`}
                    className="underline underline-offset-2"
                  >
                    {fmt.format(rebookedInto.startsAt)}
                  </Link>
                </Detail>
                <Detail icon="created" label="Rebooked on">
                  {fmt.format(rebookedInto.createdAt)}
                </Detail>
              </>
            )}
            <Detail icon="created" label="Created" muted>
              {fmt.format(booking.createdAt)}
            </Detail>
          </dl>
          {pendingCorrection && (
            <p
              role="status"
              className="mb-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300"
            >
              A payment correction asked by {pendingCorrection.requester} is waiting for approval (
              “{pendingCorrection.reason}”). The recorded payments below stay until an admin{' '}
              <Link href="/admin/finances?tab=approvals" className="underline">
                approves it
              </Link>
              .
            </p>
          )}
          <div className="mb-3 divide-y divide-violet-100 rounded-md border border-violet-200/60 bg-white text-sm dark:divide-violet-900/40 dark:border-violet-900/40 dark:bg-zinc-950">
            <div className="flex items-center justify-between px-4 py-2.5">
              <span className="text-zinc-500">Package price</span>
              <span className="font-medium text-zinc-800 dark:text-zinc-200">
                {fmtMoney(booking.package?.price ?? '0')}
              </span>
            </div>
            {packageCredit > 0 && (
              <div className="flex items-center justify-between px-4 py-2.5">
                <span className="text-zinc-500">
                  Paid on original booking
                  {rebookedFrom && (
                    <Link
                      href={`/admin/bookings/${rebookedFrom.id}`}
                      className="ml-1.5 text-xs text-zinc-400 underline underline-offset-2"
                    >
                      {fmtPhDate.format(rebookedFrom.startsAt)}
                    </Link>
                  )}
                </span>
                <span className="font-medium text-zinc-800 dark:text-zinc-200">
                  −{fmtMoney(String(packageCredit))}
                </span>
              </div>
            )}
            <div className="flex items-center justify-between px-4 py-2.5">
              <span className="text-zinc-500">
                Package balance
                {packagePaidBy && (
                  <span className="ml-1.5 text-xs text-zinc-400">paid by {packagePaidBy}</span>
                )}
              </span>
              <span
                className={`font-semibold ${
                  packageBalance >= 0.01
                    ? 'text-orange-600 dark:text-orange-400'
                    : packageBalance <= -0.01
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-emerald-600 dark:text-emerald-400'
                }`}
              >
                {packageBalance >= 0.01
                  ? packageAmountPaid >= 0.01
                    ? `${fmtMoney(String(packageAmountPaid))} paid · ${fmtMoney(String(packageBalance))} due`
                    : fmtMoney(String(packageBalance))
                  : packageBalance <= -0.01
                    ? `Overpaid ${fmtMoney(String(-packageBalance))} · ${fmtMoney(String(packageAmountPaid))} paid`
                    : 'Fully paid'}
              </span>
            </div>
            <div className="flex items-center justify-between px-4 py-2.5">
              <span className="text-zinc-500">
                Add-ons total
                {addonsTotal > 0 && (
                  <a
                    href="#addons-payment"
                    className={`ml-1.5 text-xs ${
                      addonsBalance >= 0.01
                        ? 'text-orange-600 dark:text-orange-400'
                        : 'text-zinc-400'
                    }`}
                  >
                    {addonsBalance >= 0.01
                      ? `${fmtMoney(String(addonsBalance))} balance`
                      : addonsBalance <= -0.01
                        ? `overpaid ${fmtMoney(String(-addonsBalance))}`
                        : 'paid'}
                  </a>
                )}
              </span>
              <span className="font-medium text-zinc-800 dark:text-zinc-200">
                {addonsTotal > 0 ? fmtMoney(String(addonsTotal)) : '—'}
              </span>
            </div>
          </div>
          {(packageDueHere > 0 || packageAmountPaid !== 0) && (
            <RecordPaymentForm
              bookingId={id}
              title="Record deposit payment"
              triggerLabel="Record deposit payment"
              amountFieldName="amountPaid"
              modeFieldName="paymentModeId"
              amountHelpText="New cumulative package amount paid (₱) — deposit only, not add-ons"
              amountTotal={String(packageDueHere)}
              amountPaid={String(packageAmountPaid)}
              paymentModeId={booking.paymentMode?.id ?? booking.preferredPaymentMode?.id ?? null}
              recordedModeId={booking.paymentMode?.id ?? null}
              severalPayments={payments.filter((p) => p.bucket === 'package').length > 1}
              paymentModes={allPaymentModes}
              isAdmin={isAdmin}
              sessionDate={phDateStr(booking.startsAt)}
              action={async (formData: FormData) => {
                'use server';
                return updateBookingPayment(id, formData);
              }}
            />
          )}
        </section>

        {/* Add-ons: pick the add-ons and record their payment in one form */}
        <section
          id="addons-payment"
          className="scroll-mt-[11rem] rounded-xl border border-blue-200/60 bg-blue-50/50 p-4 dark:border-blue-900/40 dark:bg-blue-950/10"
        >
          <h2 className="mb-3 text-sm font-semibold text-zinc-900 dark:text-zinc-100">Add-ons</h2>
          <AddonsPanel
            currentAddons={addonRows.map((r, i) => ({
              addonId: r.addonId,
              name: r.addon?.name ?? 'Removed add-on',
              qty: r.qty,
              unitPrice: r.unitPrice,
              modeId: addonPaid[i]?.modeId ?? null,
              paid: addonPaid[i]?.paid ?? 0,
              parts: addonPaid[i]?.parts ?? [],
            }))}
            allAddons={allAddons.map((a) => ({
              id: a.id,
              name: a.name,
              // A % add-on (rescheduling fee) shows what it costs on this booking.
              price: addonUnitPrice(a, parseFloat(booking.package?.price ?? '0')),
            }))}
            paymentModes={allPaymentModes}
            sessionDate={phDateStr(booking.startsAt)}
            canEditItems={canEditAddons}
            isAdmin={isAdmin}
            action={async (formData: FormData) => {
              'use server';
              return saveAddonLines(id, formData);
            }}
          />
        </section>
      </div>

      {/* Payment history — every payment and correction, dated when collected */}
      <section id="payment-history" className="mb-8 scroll-mt-[11rem]">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            Payment history
          </h2>
          {payments.length > 0 && (
            <ChangeMethodDrawer
              payments={payments.map((p) => ({
                id: p.id,
                bucket: p.bucket,
                date: phDateStr(p.paidAt),
                amount: p.amount,
                modeId: p.modeId,
                mode: p.mode,
              }))}
              modes={allPaymentModes}
              isAdmin={isAdmin}
              action={async (formData: FormData) => {
                'use server';
                return changePaymentMethods(id, formData);
              }}
            />
          )}
        </div>
        {payments.length === 0 ? (
          <p className="text-sm text-zinc-400">No payments recorded yet.</p>
        ) : (
          <div className="overflow-x-auto rounded-md border border-zinc-200 dark:border-zinc-800">
            <table className="w-full text-sm">
              <thead className="bg-zinc-50 text-left text-xs text-zinc-500 dark:bg-zinc-900/50">
                <tr>
                  <th className="px-4 py-2 font-medium">Date</th>
                  <th className="px-4 py-2 font-medium">For</th>
                  <th className="px-4 py-2 font-medium">Method</th>
                  <th className="px-4 py-2 font-medium">Recorded by</th>
                  <th className="px-4 py-2 text-right font-medium">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {payments.map((p) => (
                  <tr key={p.id}>
                    <td className="whitespace-nowrap px-4 py-2 text-zinc-700 dark:text-zinc-300">
                      {fmt.format(p.paidAt)}
                    </td>
                    <td className="px-4 py-2 text-zinc-700 dark:text-zinc-300">
                      {p.bucket === 'package' ? 'Package / deposit' : 'Add-ons'}
                      {p.amount < 0 && (
                        <span className="ml-1 text-xs text-zinc-400">(correction)</span>
                      )}
                    </td>
                    <td className="px-4 py-2 text-zinc-700 dark:text-zinc-300">
                      {p.mode ?? <span className="text-zinc-400">—</span>}
                    </td>
                    <td className="px-4 py-2 text-zinc-500">{p.recordedBy ?? '—'}</td>
                    <td
                      className={`whitespace-nowrap px-4 py-2 text-right font-medium ${
                        p.amount < 0
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-zinc-900 dark:text-zinc-100'
                      }`}
                    >
                      {p.amount < 0
                        ? `−${fmtMoney(String(-p.amount))}`
                        : fmtMoney(String(p.amount))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Notes */}
      <section className="mb-8">
        <h2 className="mb-3 text-sm font-semibold text-zinc-900 dark:text-zinc-100">Notes</h2>
        <NotesForm bookingId={id} currentNotes={booking.notes ?? ''} />
      </section>
    </div>
  );
}

/** "Thu, Dec 3" in PH time, for the advance-booking pills. */
const fmtShortDay = new Intl.DateTimeFormat('en-PH', {
  timeZone: PH_TIMEZONE,
  weekday: 'short',
  month: 'short',
  day: 'numeric',
});

const DETAIL_ICONS = {
  calendar:
    'M5.75 2a.75.75 0 0 1 .75.75V4h7V2.75a.75.75 0 0 1 1.5 0V4h.25A2.75 2.75 0 0 1 18 6.75v8.5A2.75 2.75 0 0 1 15.25 18H4.75A2.75 2.75 0 0 1 2 15.25v-8.5A2.75 2.75 0 0 1 4.75 4H5V2.75A.75.75 0 0 1 5.75 2Zm-1 5.5c-.69 0-1.25.56-1.25 1.25v6.5c0 .69.56 1.25 1.25 1.25h10.5c.69 0 1.25-.56 1.25-1.25v-6.5c0-.69-.56-1.25-1.25-1.25H4.75Z',
  duration:
    'M10 18a8 8 0 1 0 0-16 8 8 0 0 0 0 16Zm.75-13a.75.75 0 0 0-1.5 0v5c0 .2.08.39.22.53l3 3a.75.75 0 1 0 1.06-1.06l-2.78-2.78V5Z',
  start:
    'M2 10a8 8 0 1 1 16 0 8 8 0 0 1-16 0Zm6.39-2.908a.75.75 0 0 1 .766.027l3.5 2.25a.75.75 0 0 1 0 1.262l-3.5 2.25A.75.75 0 0 1 8 12.25v-4.5a.75.75 0 0 1 .39-.658Z',
  end: 'M2 10a8 8 0 1 1 16 0 8 8 0 0 1-16 0Zm5-2.25A.75.75 0 0 1 7.75 7h4.5a.75.75 0 0 1 .75.75v4.5a.75.75 0 0 1-.75.75h-4.5a.75.75 0 0 1-.75-.75v-4.5Z',
  payment:
    'M1 4.75C1 3.784 1.784 3 2.75 3h14.5c.966 0 1.75.784 1.75 1.75v10.5A1.75 1.75 0 0 1 17.25 17H2.75A1.75 1.75 0 0 1 1 15.25V4.75ZM2.5 8v7.25c0 .138.112.25.25.25h14.5a.25.25 0 0 0 .25-.25V8h-15Zm15-1.5v-1.75a.25.25 0 0 0-.25-.25H2.75a.25.25 0 0 0-.25.25V6.5h15ZM4 12.25a.75.75 0 0 1 .75-.75h3.5a.75.75 0 0 1 0 1.5h-3.5a.75.75 0 0 1-.75-.75Z',
  created:
    'M10 18a8 8 0 1 0 0-16 8 8 0 0 0 0 16Zm.75-11.25a.75.75 0 0 0-1.5 0v2.5h-2.5a.75.75 0 0 0 0 1.5h2.5v2.5a.75.75 0 0 0 1.5 0v-2.5h2.5a.75.75 0 0 0 0-1.5h-2.5v-2.5Z',
} as const;

/** How the original booking stood when it was rebooked. */
const REBOOKED_FROM_LABEL: Record<string, string> = {
  pending: 'pending',
  confirmed: 'confirmed',
  no_show: 'a no-show',
  cancelled: 'cancelled',
};

/** One item in Booking details: icon, small label, value. */
function Detail({
  icon,
  label,
  muted,
  children,
}: {
  icon: keyof typeof DETAIL_ICONS;
  label: string;
  muted?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-start gap-2">
      <svg
        aria-hidden="true"
        viewBox="0 0 20 20"
        fill="currentColor"
        className={`mt-0.5 size-4 shrink-0 ${muted ? 'text-zinc-400' : 'text-violet-500 dark:text-violet-400'}`}
      >
        <path fillRule="evenodd" clipRule="evenodd" d={DETAIL_ICONS[icon]} />
      </svg>
      <div className="min-w-0">
        <dt className="text-xs text-zinc-500">{label}</dt>
        <dd
          className={
            muted
              ? 'text-zinc-600 dark:text-zinc-400'
              : 'font-medium text-zinc-800 dark:text-zinc-200'
          }
        >
          {children}
        </dd>
      </div>
    </div>
  );
}
