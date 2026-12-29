/**
 * Add-ons are paid line by line: each add-on line has one method and an
 * amount paid ("Not paid yet" = no method, ₱0). The ledger (`booking_payments`,
 * bucket `addons`) stays the money record; these helpers turn lines into
 * per-method totals, compare them with the ledger, and spread old payments
 * over lines saved before per-line payments existed.
 */

export interface AddonPayLine {
  /** Line total (qty × unit price). */
  total: number;
  modeId: string | null;
  /** Null when the line was saved before per-line payments. */
  paid: number | null;
}

export interface MethodAmount {
  modeId: string | null;
  amount: number;
}

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Sum per method, in first-seen order. Zero totals are dropped. */
export function methodTotals(rows: MethodAmount[]): MethodAmount[] {
  const map = new Map<string | null, number>();
  for (const r of rows) map.set(r.modeId, round2((map.get(r.modeId) ?? 0) + r.amount));
  return [...map]
    .filter(([, v]) => Math.abs(v) >= 0.005)
    .map(([modeId, amount]) => ({ modeId, amount }));
}

/** What each line says was paid, per method. */
export function lineTotals(lines: { modeId: string | null; paid: number }[]): MethodAmount[] {
  return methodTotals(
    lines.filter((l) => l.paid > 0).map((l) => ({ modeId: l.modeId, amount: l.paid })),
  );
}

function sameTotals(a: MethodAmount[], b: MethodAmount[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((x) => {
    const y = b.find((m) => m.modeId === x.modeId);
    return y !== undefined && Math.abs(y.amount - x.amount) < 0.005;
  });
}

/**
 * Each line's method and amount paid, consistent with the ledger.
 * Saved per-line values are used when they add up to the ledger per method;
 * otherwise (older lines, or the ledger changed elsewhere, e.g. Change payment
 * method or an approved correction) the ledger's payments are spread over the
 * lines in order, each line taking the method that paid most of it.
 */
export function allocateLines(
  lines: AddonPayLine[],
  ledger: MethodAmount[],
): { modeId: string | null; paid: number }[] {
  const ledgerTotals = methodTotals(ledger).filter((m) => m.amount > 0);
  if (lines.every((l) => l.paid !== null)) {
    const stored = lines.map((l) => ({ modeId: l.modeId, paid: l.paid ?? 0 }));
    if (sameTotals(lineTotals(stored), ledgerTotals)) return stored;
  }
  const left = ledgerTotals.map((m) => ({ ...m }));
  return lines.map((line) => {
    let need = round2(line.total);
    const parts: MethodAmount[] = [];
    for (const m of left) {
      if (need <= 0) break;
      const take = round2(Math.min(need, m.amount));
      if (take <= 0) continue;
      m.amount = round2(m.amount - take);
      need = round2(need - take);
      parts.push({ modeId: m.modeId, amount: take });
    }
    const paid = round2(parts.reduce((s, p) => s + p.amount, 0));
    const main = parts.reduce<MethodAmount | null>(
      (a, p) => (!a || p.amount > a.amount ? p : a),
      null,
    );
    return { modeId: paid > 0 ? (main?.modeId ?? null) : null, paid };
  });
}

/** Per-method change from `before` to `after` (non-zero only). */
export function methodDeltas(before: MethodAmount[], after: MethodAmount[]): MethodAmount[] {
  const ids = [...new Set([...before, ...after].map((m) => m.modeId))];
  return ids
    .map((modeId) => {
      const b = before.find((m) => m.modeId === modeId)?.amount ?? 0;
      const a = after.find((m) => m.modeId === modeId)?.amount ?? 0;
      return { modeId, amount: round2(a - b) };
    })
    .filter((d) => Math.abs(d.amount) >= 0.005);
}

/** True when the change lowers or moves money already recorded (not just new money). */
export const editsRecorded = (deltas: MethodAmount[]) => deltas.some((d) => d.amount < 0);

/** The method that carries most of the add-ons money, for the booking's summary field. */
export function mainMethod(totals: MethodAmount[]): string | null {
  const best = totals
    .filter((t) => t.amount > 0)
    .reduce<MethodAmount | null>((a, t) => (!a || t.amount > a.amount ? t : a), null);
  return best?.modeId ?? null;
}

/** Why a line's payment can't be saved, or null. */
export function linePaymentError(line: {
  name: string;
  total: number;
  modeId: string | null;
  paid: number;
}): string | null {
  if (line.paid < 0) return `${line.name}: the amount paid can't be negative.`;
  if (line.paid > 0 && !line.modeId) return `${line.name}: choose how it was paid.`;
  if (round2(line.paid) > round2(line.total) + 0.004) {
    return `${line.name}: paid can't be more than its total (₱${line.total.toFixed(2)}).`;
  }
  return null;
}
