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
 * Saved per-line values are used when they add up to the ledger per method.
 * Otherwise (older lines, or the ledger changed elsewhere, e.g. Change payment
 * method or an approved correction) each method's total is placed whole on one
 * line where it fits (an unpaid line it fills exactly, then the smallest unpaid line it fits, then
 * any line),
 * largest method first. A method that fits nowhere whole is spread over the
 * lines in order; a line paid by several methods lists them in `parts`.
 * Either way the lines add up to the ledger per method.
 */
export function allocateLines(
  lines: AddonPayLine[],
  ledger: MethodAmount[],
): { modeId: string | null; paid: number; parts: MethodAmount[] }[] {
  const ledgerTotals = methodTotals(ledger).filter((m) => m.amount > 0);
  if (lines.every((l) => l.paid !== null)) {
    const stored = lines.map((l) => ({ modeId: l.modeId, paid: l.paid ?? 0 }));
    if (sameTotals(lineTotals(stored), ledgerTotals)) {
      return stored.map((l) => ({
        ...l,
        parts: l.paid > 0 ? [{ modeId: l.modeId, amount: l.paid }] : [],
      }));
    }
  }
  const parts: MethodAmount[][] = lines.map(() => []);
  const room = (i: number) =>
    round2((lines[i]?.total ?? 0) - (parts[i] ?? []).reduce((s, p) => s + p.amount, 0));
  const byAmount = [...ledgerTotals].sort((x, y) => y.amount - x.amount);
  for (const m of byAmount) {
    const idx = lines.map((_, i) => i);
    const fits = (i: number) => Math.abs(room(i) - m.amount) < 0.005;
    const exactUnpaid = idx.find((i) => parts[i]?.length === 0 && fits(i));
    const exact = idx.find(fits);
    const unpaid = idx
      .filter((i) => parts[i]?.length === 0 && room(i) >= m.amount - 0.004)
      .sort((x, y) => room(x) - room(y))[0];
    const any = idx.filter((i) => room(i) >= m.amount - 0.004).sort((x, y) => room(x) - room(y))[0];
    const target = exactUnpaid ?? unpaid ?? exact ?? any;
    if (target !== undefined) {
      parts[target]?.push({ ...m });
      continue;
    }
    let left = m.amount;
    for (const i of idx) {
      if (left <= 0) break;
      const take = round2(Math.min(left, room(i)));
      if (take <= 0) continue;
      parts[i]?.push({ modeId: m.modeId, amount: take });
      left = round2(left - take);
    }
  }
  return parts.map((ps) => {
    const merged = methodTotals(ps);
    const paid = round2(merged.reduce((s, p) => s + p.amount, 0));
    return { modeId: paid > 0 ? mainMethod(merged) : null, paid, parts: merged };
  });
}

/** An add-on line as the form shows it: `allocateLines` output plus its add-on. */
export interface ShownLine {
  addonId: string;
  modeId: string | null;
  paid: number;
  parts: MethodAmount[];
}

/** A line as submitted: one method and the amount paid. */
export interface SubmittedLine {
  addonId: string;
  modeId: string | null;
  paid: number;
}

/** The line was saved with the method and amount the form showed for it. */
export function isUnchangedLine(line: SubmittedLine, shown: ShownLine | undefined): boolean {
  return (
    shown !== undefined &&
    shown.modeId === line.modeId &&
    Math.abs(round2(shown.paid) - round2(line.paid)) < 0.005
  );
}

/** What was recorded per method, as the form showed it over the lines. */
export function shownTotals(shown: ShownLine[]): MethodAmount[] {
  return methodTotals(shown.flatMap((l) => l.parts));
}

/**
 * What the submitted lines say was paid, per method. A line left as shown
 * keeps the methods it was recorded under (an older split, or money recorded
 * without a method), so saving it unchanged moves nothing. Ledger money that
 * no line shows (e.g. ₱0.50 paid above a line's total) is not counted on
 * either side, so it stays as recorded.
 */
export function submittedTotals(lines: SubmittedLine[], shown: ShownLine[]): MethodAmount[] {
  const byId = new Map(shown.map((s) => [s.addonId, s]));
  return methodTotals(
    lines.flatMap((l) => {
      const s = byId.get(l.addonId);
      if (s && isUnchangedLine(l, s)) return s.parts;
      return l.paid > 0 ? [{ modeId: l.modeId, amount: l.paid }] : [];
    }),
  );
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
  /** Left as shown: money recorded without a method may stay that way. */
  unchanged?: boolean;
}): string | null {
  if (line.paid < 0) return `${line.name}: the amount paid can't be negative.`;
  if (line.paid > 0 && !line.modeId && !line.unchanged) {
    return `${line.name}: choose how it was paid.`;
  }
  if (round2(line.paid) > round2(line.total) + 0.004) {
    return `${line.name}: paid can't be more than its total (₱${line.total.toFixed(2)}).`;
  }
  return null;
}
