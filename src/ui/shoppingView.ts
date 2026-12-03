/**
 * The shopping screen's sections, built from engine output.
 *
 * PURE. No React, no database, and — the important one — NO ARITHMETIC.
 * `requirementsForRange` consolidated the quantities and `outstandingShopping`
 * subtracted stock and purchases; this file groups, labels and routes what they
 * returned. Rule 5 allows exactly one implementation of each step, so a second
 * subtraction here would be a second answer free to disagree with the first.
 *
 * Three things it exists to prevent, all of them silent:
 *
 *   - a line the engine could not quantify vanishing from the screen (Rule 8);
 *   - an unreconciled stock row being treated as absent, so the outstanding figure
 *     over-states and he re-buys what is already in the cupboard (Rule 4);
 *   - an assumed pack size being trusted, which makes the pack COUNT wrong on the
 *     one screen where he acts on it.
 */

import { readableDate } from './jobLabel';
import { routeGaps, type CheckYourself, type Flag } from './gapRouting';
import type { OutstandingLine, RequirementGap } from '../engine/shopping';
import type { Ingredient, IngredientId, StockQuantity, Supplier } from '../engine/types';

export interface ShoppingLine {
  readonly ingredientId: IngredientId;
  readonly name: string;
  /** What goes in the trolley — "2 × 1 kg". Null when no pack size is set. */
  readonly buy: string | null;
  /** The outstanding amount in stock units. Always present, even when `buy` is not. */
  readonly outstanding: string;
  /** The reasoning, so the figure is checkable rather than trusted. */
  readonly workings: string;
  /** A caveat on the line itself: assumed pack, or no pack size. Null when neither. */
  readonly note: string | null;
}

export interface SupplierGroup {
  readonly supplierName: string;
  readonly lines: readonly ShoppingLine[];
}

export interface SurplusNote {
  readonly label: string;
}

export interface ShoppingView {
  readonly groups: readonly SupplierGroup[];
  readonly checkYourself: readonly CheckYourself[];
  readonly needsFixing: readonly Flag[];
  readonly surplus: readonly SurplusNote[];
  /**
   * True when there is genuinely nothing to buy — including when everything is
   * already in stock. Distinct from "no jobs in this window", which the screen
   * words differently. A working app that looks broken is a support call.
   */
  readonly nothingToBuy: boolean;
}

const NO_SUPPLIER = 'No supplier set';

/** Trims float noise. 0.30000000000000004 kg helps nobody in a supermarket. */
const qty = (q: StockQuantity): string => {
  const value = Number.isInteger(q.value) ? q.value : Number(q.value.toFixed(3));
  return `${value} ${q.unit}`;
};

export function buildShoppingView(
  lines: readonly OutstandingLine[],
  gaps: readonly RequirementGap[],
  ingredients: readonly Ingredient[],
  suppliers: readonly Supplier[],
  /**
   * Ingredients with a stock count on record. When given, an ingredient with no
   * count reads "stock not counted" instead of "0 in stock" — the list still
   * orders the full amount (correctly: nothing known on the shelf), but a 0 he
   * never typed must not appear as if he had counted and found none (Rule 8).
   */
  counted?: ReadonlySet<string>,
): ShoppingView {
  const ingredientById = new Map(ingredients.map((i) => [i.id, i]));
  const supplierById = new Map(suppliers.map((s) => [s.id, s]));

  const byGroup = new Map<string, ShoppingLine[]>();
  const checkYourself: CheckYourself[] = [];
  const surplus: SurplusNote[] = [];

  for (const line of lines) {
    const ingredient = ingredientById.get(line.ingredientId);

    // Rule 4 reaching the surface. `sumInto` refused to add stock it could not
    // convert and counted it instead, so `outstanding` did not have it subtracted
    // and therefore OVER-states. Saying "too high" rather than "wrong" matters:
    // the wrong direction would send him buying more of what he already has.
    if (line.unreconciled > 0) {
      checkYourself.push({
        label: `${line.name} — ${line.unreconciled} stock entr${line.unreconciled === 1 ? 'y' : 'ies'} not counted`,
        why: `Some stock could not be converted to ${line.outstanding.unit}, so it was left out of the sum. The amount to buy may be too high — check the cupboard.`,
      });
    }

    if (line.surplus !== null) {
      surplus.push({ label: `${line.name} — ${qty(line.surplus)} more than this window needs` });
    }

    // No line ever reads "buy 0". Fully covered by stock is not a shopping line.
    if (line.outstanding.value <= 0) continue;

    const pack = ingredient?.pack ?? null;

    let note: string | null = null;
    if (line.packs === null) {
      // The QUANTITY still stands — only how it is sold is unknown (Rule 8).
      note = 'no pack size set — buy by quantity';
    } else if (pack?.assumed === true) {
      note = 'pack size is assumed, not confirmed — the pack count may be wrong';
    }

    const supplierId = ingredient?.supplierId ?? null;
    const supplier = supplierId === null ? undefined : supplierById.get(supplierId);
    const groupName = supplier?.name ?? NO_SUPPLIER;

    const group = byGroup.get(groupName) ?? [];
    group.push({
      ingredientId: line.ingredientId,
      name: line.name,
      buy:
        line.packs === null || pack === null
          ? null
          : `${line.packs.packs} × ${pack.size} ${pack.unit}`,
      outstanding: qty(line.outstanding),
      workings: [
        `need ${qty(line.required)}`,
        counted !== undefined && !counted.has(line.ingredientId)
          ? 'stock not counted'
          : `${qty(line.onHand)} in stock`,
        `${qty(line.purchased)} bought`,
        `buy ${qty(line.outstanding)}`,
      ].join(' · '),
      note,
    });
    byGroup.set(groupName, group);
  }

  const routed = routeGaps(gaps);

  const groups = [...byGroup.entries()]
    .map(([supplierName, groupLines]) => ({ supplierName, lines: groupLines }))
    // Named suppliers alphabetically; the unassigned pile last. He shops supplier
    // by supplier, and the leftovers are what he sorts out at the end.
    .sort((a, b) => {
      if (a.supplierName === NO_SUPPLIER) return 1;
      if (b.supplierName === NO_SUPPLIER) return -1;
      return a.supplierName.localeCompare(b.supplierName, undefined, { sensitivity: 'base' });
    });

  return {
    groups,
    checkYourself: [...checkYourself, ...routed.checkYourself],
    needsFixing: routed.needsFixing,
    surplus,
    nothingToBuy: groups.length === 0,
  };
}

// ---------------------------------------------------------------------------
// The plain-text export
// ---------------------------------------------------------------------------

/**
 * The list as text, for WhatsApp.
 *
 * This is the version that LEAVES the app, and it is the one most likely to be
 * read in a supermarket. So every caveat travels with it: an assumed pack size, an
 * item that has to be judged by eye, a record that needs fixing. A tidier export
 * that dropped them would read as complete while being exactly as incomplete as
 * the screen said it was.
 *
 * The window is named for the same reason. A list found in a chat thread three
 * days later is only usable if it says what it was for.
 */
export function shoppingText(view: ShoppingView, from: string, to: string): string {
  const say = (d: string): string => readableDate(d) ?? d;
  // The year stays: a list without dates is a list you cannot trust twice.
  const year = /^\d{4}/.test(to) ? ` ${to.slice(0, 4)}` : '';
  const out: string[] = [`Shopping — ${say(from)} – ${say(to)}${year}`, ''];

  if (view.nothingToBuy) {
    out.push('Nothing to buy — everything needed is already in stock.', '');
  }

  for (const group of view.groups) {
    out.push(`*${group.supplierName}*`);

    for (const line of group.lines) {
      // Pack-led where a pack is known, quantity-led where it is not. Never both,
      // and never neither.
      out.push(`- ${line.buy ?? line.outstanding} ${line.name}`);
      if (line.note !== null) out.push(`    (${line.note})`);
    }

    out.push('');
  }

  if (view.checkYourself.length > 0) {
    out.push('*CHECK THESE YOURSELF*');
    for (const item of view.checkYourself) out.push(`- ${item.label}`);
    out.push('');
  }

  if (view.needsFixing.length > 0) {
    out.push('*NEEDS FIXING*');
    for (const flag of view.needsFixing) out.push(`- ${flag.label} (${flag.where})`);
    out.push('');
  }

  return out.join('\n').trimEnd();
}

export type { CheckYourself, Flag };

/**
 * Ticks → the engine's "already bought" input.
 *
 * A tick is mostly a DONE flag: tapping the circle records 0 bought, and the
 * first tap on a line has no unit yet (the column is nullable). Fed straight in,
 * that 0-in-"" could not be converted, so the engine set it aside and the screen
 * warned "1 stock entry not counted" for something that was never a count.
 *
 * Exact, not a guess: a 0 adds nothing whatever its unit, so 0-quantity rows are
 * left out; a blank unit falls back to the ingredient's own stock unit, as the
 * row mapper always said it would ("at the point of use"). Any real quantity in
 * a real unit goes through untouched — and if THAT will not convert, the warning
 * still shows, as it should.
 */
export function purchasesFromTicks(
  ticks: readonly {
    readonly ingredientId: string;
    readonly qtyBought: { readonly value: number; readonly unit: string };
  }[],
  ingredients: readonly Ingredient[],
): { ingredientId: Ingredient['id']; qty: { value: number; unit: Ingredient['stockUnit'] } }[] {
  const stockUnitOf = new Map(ingredients.map((i) => [i.id as string, i.stockUnit]));
  return ticks
    .filter((t) => t.qtyBought.value !== 0)
    .map((t) => ({
      ingredientId: t.ingredientId as Ingredient['id'],
      qty: {
        value: t.qtyBought.value,
        unit: (t.qtyBought.unit !== ''
          ? t.qtyBought.unit
          : (stockUnitOf.get(t.ingredientId) ?? '')) as Ingredient['stockUnit'],
      },
    }));
}
