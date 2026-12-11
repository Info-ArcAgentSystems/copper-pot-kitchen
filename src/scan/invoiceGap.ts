/**
 * Closing the gap: a reading that is CLOSE to its receipt's total, corrected by
 * him against the paper, line by line, until it adds up exactly.
 *
 * FOUND LIVE (11 Dec): an Aldi receipt read 69 lines, 68 of them right, €0.20
 * short — the same price slipped onto the wrong line on every read. Refusing it
 * outright was correct (nothing unchecked is used) but left him nowhere to go.
 * So the reading stays on screen with the gap stated, and he fixes the wrong
 * line from the receipt in his hand.
 *
 * THE CHECK DOES NOT LOOSEN. A corrected reading goes on only when
 * `reconcileReason` passes on it — lines sum exactly to a printed total, and
 * match the printed item count. A correction is his figure, from the paper;
 * the app never proposes one ("€0.20 short" never becomes "add a €0.20 line").
 */
import { reconcileReason, trustedTotals, type InvoiceRead } from './invoice';

type Line = InvoiceRead['lines'][number];

export interface Gap {
  /** What the lines add up to now, in cents — null while any line has no price. */
  readonly sumCents: number | null;
  /** The totals printed on the receipt. */
  readonly totalsCents: readonly number[];
  /** Printed total nearest the sum, minus the sum. Positive: lines are short. */
  readonly shortByCents: number | null;
  /** Lines with no price yet. */
  readonly unpriced: number;
  /** True only when the full check passes. */
  readonly addsUp: boolean;
  /** Why not, in his words, when it doesn't. */
  readonly reason: string | null;
}

/** Can this refused reading be fixed by hand? Only one with a printed total to fix it TO. */
export function canCloseGap(read: InvoiceRead): boolean {
  return read.foreignCurrency === null && (read.printedTotalsCents ?? []).length > 0 && read.lines.length > 0;
}

export function gapOf(read: InvoiceRead): Gap {
  const totals = trustedTotals(read.printedTotalsCents ?? []);
  const unpriced = read.lines.filter((l) => l.lineTotalCents === null).length;
  const sum = unpriced > 0 ? null : read.lines.reduce((a, l) => a + (l.lineTotalCents ?? 0), 0);
  const nearest =
    sum === null || totals.length === 0
      ? null
      : totals.reduce((best, t) => (Math.abs(t - sum) < Math.abs(best - sum) ? t : best), totals[0] ?? 0);
  const reason = reconcileReason(read);
  return {
    sumCents: sum,
    totalsCents: totals,
    shortByCents: nearest === null || sum === null ? null : nearest - sum,
    unpriced,
    addsUp: reason === null,
    reason,
  };
}

/** His price for one line, typed from the receipt. Null clears it. */
export function withLinePrice(read: InvoiceRead, at: number, cents: number | null): InvoiceRead {
  return { ...read, lines: read.lines.map((l, i) => (i === at ? { ...l, lineTotalCents: cents } : l)) };
}

/**
 * His reading of the receipt's TOTAL, from the paper — replacing what the
 * scanner read for it.
 *
 * FOUND LIVE (11 Dec, 21:40): every line read right, summing to the €136.39 on
 * the receipt — and the total read as €136.89, so a correct reading was
 * refused. The total is the biggest figure on a receipt; checking it against
 * the paper is one glance, where checking 69 lines is a chore. It is asked
 * FIRST. Typed by him, never offered from the lines' sum — that would rubber-
 * stamp whatever the lines say. The item count, when printed, still has to match.
 */
export function withTotal(read: InvoiceRead, cents: number): InvoiceRead {
  return { ...read, printedTotalsCents: [cents] };
}

/** A line that is not on the receipt — read twice, or made up. */
export function withoutLine(read: InvoiceRead, at: number): InvoiceRead {
  return { ...read, lines: read.lines.filter((_, i) => i !== at) };
}

/** A line that is on the receipt but was not read. At the end; order doesn't price anything. */
export function withLine(read: InvoiceRead, description: string, cents: number): InvoiceRead {
  const line: Line = { description: description.trim(), quantity: 1, unit: null, lineTotalCents: cents };
  return { ...read, lines: [...read.lines, line] };
}

/**
 * Lines worth checking first: the same item read at DIFFERENT prices on one
 * receipt ("PUDDING WHITE 0.99", "PUDDING WHITE 0.75"). A shop charges one price
 * for one item on one day, so one of them is likely misread. Only points; never
 * says which figure is right.
 */
export function lookTwice(read: InvoiceRead): ReadonlySet<number> {
  const prices = new Map<string, Set<number | null>>();
  for (const l of read.lines) {
    const key = l.description.trim().toUpperCase();
    const set = prices.get(key) ?? new Set<number | null>();
    set.add(l.lineTotalCents);
    prices.set(key, set);
  }
  const out = new Set<number>();
  read.lines.forEach((l, i) => {
    if ((prices.get(l.description.trim().toUpperCase())?.size ?? 0) > 1) out.add(i);
  });
  return out;
}
