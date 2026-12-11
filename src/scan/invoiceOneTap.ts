/**
 * ONE PHOTO, ONE TAP.
 *
 * FOUND LIVE (11 Dec): a 69-line Aldi receipt that read perfectly still took a
 * supplier tap, an "Add all" checklist of 24 rows each needing "how you count
 * it", eight conflicts, a re-scan and a confirm — "hard even with your
 * instructions; how much more for a first-time user". Every one of those
 * answers was already on the receipt.
 *
 * So the screen leads with ONE action — "Save 24 prices" — and this file says
 * exactly what that tap will do before he taps it:
 *
 *   - add the supplier, if it is new
 *   - add every new FOOD line as an ingredient, counted as the receipt measures
 *     it (`startRows`); lines the scanner says are not food are left out, one
 *     tap to include
 *   - remember the shop's product code on each ingredient, so the next receipt
 *     from that shop matches on it
 *   - save the prices — the same review, against the ingredients as they will
 *     be, so the number on the button is the number saved
 *
 * The reading has already added up to the receipt's printed total before any
 * of this is offered (`reconcileReason`). Nothing here loosens a check; the
 * review's own rules decide every price, exactly as before.
 *
 * Pure: the plan is computed; `saveInOneTap` in commit.ts carries it out.
 */
import type { Ingredient, IngredientId, KitchenId, Supplier, SupplierId } from '../engine/types';
import { rowProblem, rowToIngredient, startRows, type BulkRow, type LineToAdd } from './bulkIngredients';
import { reviewInvoice, type InvoiceOwnerData, type InvoiceRead, type InvoiceReview } from './invoice';
import { tidyName } from './jobDraft';
import { groupLines } from '../ui/invoiceView';

export interface OneTapPlan {
  /** The supplier's name to add, when it isn't one of his yet. */
  readonly supplierToAdd: string | null;
  /** Every new line's row, as it will be added (or left out). */
  readonly rows: readonly BulkRow[];
  /** Rows that will be added. */
  readonly toCreate: readonly BulkRow[];
  /** Ticked rows that can't be added as they stand, and why. */
  readonly blocked: readonly { readonly row: BulkRow; readonly problem: string }[];
  /** Product codes to remember on ingredients he already has. */
  readonly codesToLearn: readonly { readonly ingredient: Ingredient; readonly code: string }[];
  /** Prices the tap will save — the review against the ingredients as they will be. */
  readonly pricesToSave: number;
  /** What the tap still can't settle, in his words. */
  readonly stillNeedsYou: readonly string[];
  /** The review as it will stand after the tap. */
  readonly after: InvoiceReview;
}

const PLANNED_SUPPLIER = 'planned-supplier' as SupplierId;

/** The new lines of a review: one per receipt description, food flag and code kept. */
function newLinesOf(review: InvoiceReview): LineToAdd[] {
  return groupLines(review.lines)
    .filter((g) => {
      const p = g.lines[0]?.price;
      return p !== undefined && p.kind === 'no_ingredient' && p.reason === 'new';
    })
    .map((g) => ({
      description: g.description,
      articleCode: g.lines.map((l) => l.articleCode ?? null).find((c) => c !== null) ?? null,
      food: g.lines.some((l) => l.food === false) ? false : null,
    }));
}

/**
 * What one tap will do. `flipped` holds the descriptions he has ticked or
 * unticked against the default (not-food lines start unticked).
 */
export function planOneTap(
  read: InvoiceRead,
  owner: InvoiceOwnerData,
  kitchenId: KitchenId,
  flipped: ReadonlySet<string> = new Set(),
): OneTapPlan {
  const before = reviewInvoice(read, owner);

  const supplierToAdd =
    before.supplier.kind === 'new' ? tidyName(before.supplier.read) : null;
  const supplierId: SupplierId | null =
    before.supplier.kind === 'matched' ? before.supplier.record.id : supplierToAdd !== null ? PLANNED_SUPPLIER : null;

  const rows = startRows(newLinesOf(before)).map((r) =>
    flipped.has(r.description) ? { ...r, include: !r.include } : r,
  );
  const ticked = rows.filter((r) => r.include);
  const checked = ticked.map((row) => ({
    row,
    problem: rowProblem(row, owner.ingredients, ticked.filter((o) => o !== row)),
  }));
  const toCreate = checked.filter((c) => c.problem === null).map((c) => c.row);
  const blocked = checked.flatMap((c) => (c.problem === null ? [] : [{ row: c.row, problem: c.problem }]));

  // Codes for ingredients he already has, matched by name: learned on save, so
  // the next receipt matches on the code. Never moved off another supplier.
  const learned = new Map<string, { ingredient: Ingredient; code: string }>();
  for (const line of before.lines) {
    const code = line.articleCode ?? null;
    if (code === null || supplierId === null || line.ingredient.kind !== 'matched') continue;
    const ingredient = line.ingredient.record;
    if (ingredient.supplierCode !== null) continue;
    if (ingredient.supplierId !== null && ingredient.supplierId !== supplierId) continue;
    if (!learned.has(ingredient.id)) learned.set(ingredient.id, { ingredient, code });
  }

  // The review as it will be: his ingredients, plus the ones this tap adds.
  const planned: Ingredient[] = toCreate.map((row, i) => ({
    ...rowToIngredient(row, kitchenId, supplierId),
    id: `planned-${i}` as IngredientId,
  }));
  const suppliers: Supplier[] =
    supplierToAdd === null
      ? [...owner.suppliers]
      : [...owner.suppliers, { id: PLANNED_SUPPLIER, kitchenId, name: supplierToAdd, notes: null } as Supplier];
  const after = reviewInvoice(read, { ingredients: [...owner.ingredients, ...planned], suppliers });

  return {
    supplierToAdd,
    rows,
    toCreate,
    blocked,
    codesToLearn: [...learned.values()],
    pricesToSave: after.readyToSave ? after.priceableCount : 0,
    stillNeedsYou: [...after.gaps.map((g) => g.label), ...after.needsManualHandling],
    after,
  };
}
