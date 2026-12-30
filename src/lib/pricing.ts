/**
 * Booking pricing — pure functions, no I/O, fully unit-tested.
 * A booking total is the required package price plus every priced add-on line.
 */

export type AddonLine = {
  unitPrice: number;
  qty: number;
};

/** Round to 2 decimal places (currency-safe for numeric(10,2) amounts). */
function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/** amount_total = package price + Σ(addon.unitPrice × addon.qty). */
export function calcBookingTotal(
  packagePrice: number,
  addons: AddonLine[] = [],
  packageCredit = 0,
): number {
  const addonsTotal = addons.reduce((sum, line) => sum + line.unitPrice * line.qty, 0);
  return round2(packageDue(packagePrice, packageCredit) + addonsTotal);
}

/**
 * What the package still costs on this booking: its price less the package
 * money already paid on the booking it was rebooked from (never below 0).
 */
export function packageDue(packagePrice: number, packageCredit = 0): number {
  return round2(Math.max(0, packagePrice - packageCredit));
}

/**
 * Package money a rebooked booking carries over from the one it replaces:
 * what was paid on that booking's package plus anything it carried itself,
 * capped at the package price.
 */
export function carriedPackageCredit(original: {
  packagePrice: number;
  packagePaid: number;
  packageCredit: number;
}): number {
  return round2(
    Math.min(original.packagePrice, Math.max(0, original.packagePaid + original.packageCredit)),
  );
}

/**
 * An add-on's unit price for a booking, as a numeric(10,2) string. Fixed-price
 * add-ons cost `price`; a percentage add-on (`pricePercent` set, e.g. the
 * rescheduling fee at 50) costs that share of the booking's package price.
 */
export function addonUnitPrice(
  addon: { price: string; pricePercent: string | null },
  packagePrice: number,
): string {
  if (addon.pricePercent === null) return addon.price;
  return round2((packagePrice * parseFloat(addon.pricePercent)) / 100).toFixed(2);
}

/** Derive payment status from the total owed and the amount paid so far. */
export function paymentStatusFor(total: number, paid: number): 'unpaid' | 'partial' | 'paid' {
  if (paid <= 0) return 'unpaid';
  if (paid >= total) return 'paid';
  return 'partial';
}

/**
 * How much more than the total was collected, rounded to centavos; 0 when the
 * booking isn't overpaid. Anything under a centavo is treated as float noise.
 */
export function overpaidAmount(total: number, paid: number): number {
  const over = round2(paid - total);
  return over >= 0.01 ? over : 0;
}

/** The line appended to a booking's notes when staff confirm an overpayment. */
export function overpaymentNoteLine(amount: number, reason: string): string {
  return `Overpaid ₱${amount.toFixed(2)}: ${reason.trim()}`;
}
