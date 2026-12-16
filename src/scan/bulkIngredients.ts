/**
 * "ADD ALL NEW LINES" — one checklist instead of a form per receipt line.
 *
 * A real receipt had ten lines that were not in his ingredients yet, each behind
 * its own "Add as ingredient" form. This turns them into rows he goes down once:
 * a name, how he counts it, and the pack — then one tap adds every row that is
 * complete.
 *
 * WHAT IS FILLED IN, AND WHAT IS NOT:
 *
 *   name        from the receipt, tidied ("BASMATI RICE 1KG" → "Basmati Rice
 *               1KG"). Keeping the receipt's words is what lets the line match
 *               the new ingredient the moment it exists.
 *   pack        ONLY where the line prints one plain size (`packFromLine`, code,
 *               never the model) — the size of the pack he bought. Clearable.
 *   stock unit  FROM WHAT THE RECEIPT MEASURES (changed 11 Dec — it used to be
 *               left blank, and a first-time user faced 24 empty boxes he could
 *               not fill without help). The line's own measure decides it:
 *                 prints a weight ("750G")      → counted in kg
 *                 prints a volume ("2L")        → counted in L
 *                 prints a count ("6PK")        → counted each, a pack of 6
 *                 prints neither                → counted each, a pack of 1:
 *                                                 the receipt charges per item
 *               This invents no figure: the price per pack is the line total
 *               whichever way he counts, and the pack is what the line printed
 *               (or one item). It is shown on every row, said in words, and his
 *               to change.
 *   allergens   NEVER, and the screen says so afterwards — an ingredient added
 *               in bulk with no tags must not read as "no allergens" (Rule 9).
 *
 * Nothing here writes. Pure: no React, no Supabase.
 */

import { sameName } from '../engine/nameMatch';
import { packSizeIn } from '../engine/units';
import type {
  Ingredient,
  IngredientId,
  KitchenId,
  PurchaseUnit,
  StockUnit,
  SupplierId,
} from '../engine/types';
import { tidyName } from './jobDraft';
import { packCountFromLine, packFromLine } from './packFromLine';

/** The one problem every fresh row starts with — its box already asks. */
export const NEEDS_COUNT = 'Say how you count it — kg, L, each, bag…';

export interface BulkRow {
  /** The receipt line this row came from. Its key. */
  readonly description: string;
  readonly include: boolean;
  readonly name: string;
  readonly stockUnit: string;
  readonly packSize: string;
  readonly packUnit: string;
  /** Where the count came from, said back to him ("the receipt prints 750G"). */
  readonly countedFrom?: 'weight' | 'volume' | 'count' | 'item';
  /** The shop's product code on the line, saved with the ingredient. */
  readonly articleCode?: string | null;
  /** Left unticked because the scanner said it is not food. */
  readonly notFood?: boolean;
}

/** What a receipt line is, for starting its row. */
export interface LineToAdd {
  readonly description: string;
  readonly articleCode?: string | null;
  readonly food?: boolean | null;
}

/**
 * One row per new receipt line, filled from what the line itself says — see
 * the header. Accepts plain descriptions too (the older checklist).
 */
export function startRows(lines: readonly (string | LineToAdd)[]): BulkRow[] {
  return lines.map((entry) => {
    const line: LineToAdd = typeof entry === 'string' ? { description: entry } : entry;
    const description = line.description;
    const printed = packFromLine(description);
    const count = printed === null ? packCountFromLine(description) : null;
    const weight = printed !== null && (printed.unit === 'g' || printed.unit === 'kg');
    const notFood = line.food === false;
    return {
      description,
      include: !notFood,
      name: tidyName(description),
      stockUnit: printed !== null ? (weight ? 'kg' : 'L') : 'each',
      packSize: printed !== null ? String(printed.size) : String(count ?? 1),
      packUnit: printed !== null ? printed.unit : 'each',
      countedFrom: printed !== null ? (weight ? 'weight' : 'volume') : count !== null ? 'count' : 'item',
      articleCode: line.articleCode ?? null,
      notFood,
    };
  });
}

/** How the row's count was decided, in his words. */
export function countedFromSaid(row: BulkRow): string | null {
  switch (row.countedFrom) {
    case 'weight':
    case 'volume':
      return `the receipt prints ${row.packSize} ${row.packUnit}`;
    case 'count':
      return `the receipt prints a pack of ${row.packSize}`;
    case 'item':
      return 'the receipt charges per item';
    default:
      return null;
  }
}

type RowPack =
  | { readonly kind: 'none' }
  | { readonly kind: 'pack'; readonly size: number; readonly unit: string }
  | { readonly kind: 'error'; readonly why: string };

function rowPack(row: BulkRow): RowPack {
  const size = row.packSize.trim();
  const unit = row.packUnit.trim();
  if (size === '' && unit === '') return { kind: 'none' };
  if (size === '' || unit === '') return { kind: 'error', why: 'a pack needs both a size and a unit' };
  const n = Number(size);
  if (!Number.isFinite(n) || n <= 0) return { kind: 'error', why: 'the pack size must be a number above zero' };
  return { kind: 'pack', size: n, unit };
}

/**
 * What stops this row being added — or null when it is ready.
 *
 * `others` is every OTHER included row, so two rows naming the same thing are
 * caught before both are created.
 */
export function rowProblem(
  row: BulkRow,
  existing: readonly Ingredient[],
  others: readonly BulkRow[],
): string | null {
  const name = row.name.trim();
  if (name === '') return 'Give it a name';

  const have = existing.find((i) => sameName(i.name, name));
  if (have !== undefined) return `“${have.name}” is already one of your ingredients`;
  if (others.some((o) => o.include && sameName(o.name, name))) {
    return 'Another row has the same name';
  }

  const stock = row.stockUnit.trim();
  if (stock === '') return NEEDS_COUNT;

  const pack = rowPack(row);
  if (pack.kind === 'error') return `Pack: ${pack.why}`;
  if (pack.kind === 'pack' && packSizeIn(draftOf(row, stock, pack), stock as StockUnit) === null) {
    return `A ${pack.size} ${pack.unit} pack can’t be priced against ${stock} — change one, or clear the pack`;
  }
  return null;
}

function draftOf(
  row: BulkRow,
  stock: string,
  pack: { readonly size: number; readonly unit: string },
): Ingredient {
  return {
    ...rowToIngredient(row, '' as KitchenId, null),
    stockUnit: stock as StockUnit,
    pack: { size: pack.size, unit: pack.unit as PurchaseUnit, assumed: false },
  };
}

/** The ingredient a READY row becomes. Price comes from the receipt's confirm. */
export function rowToIngredient(
  row: BulkRow,
  kitchenId: KitchenId,
  supplierId: SupplierId | null,
): Ingredient {
  const pack = rowPack(row);
  return {
    id: '' as IngredientId,
    kitchenId,
    name: row.name.trim(),
    category: null,
    stockUnit: row.stockUnit.trim() as StockUnit,
    recipeUnit: null,
    recipeUnitsPerStockUnit: null,
    pack:
      pack.kind === 'pack'
        ? {
            size: pack.size,
            unit: pack.unit as PurchaseUnit,
            // The printed size of the pack he bought, kept on his tap: confirmed.
            // A size he typed himself is his own figure, but unchecked: assumed.
            // One item, on a line charged per item, is the receipt's own unit.
            assumed: !(packIsPrinted(row) || packIsTheReceiptsOwn(row)),
          }
        : null,
    supplierId,
    // The shop's code for it — only meaningful with the supplier it came from.
    supplierCode: supplierId === null ? null : (row.articleCode ?? null),
    pricePerPack: null,
    previousPrice: null,
    priceChecked: null,
    allergens: [],
  };
}

/**
 * Is the row's pack exactly the size printed on its line?
 *
 * When it is, the line's count is a count of PACKS ("BASMATI RICE 1KG, 1" is one
 * 1 kg bag), so the receipt can price it at once. When he typed a different
 * pack, the count's meaning is his to say, on the line.
 */
/** A pack of one item, or of the count the line prints — as the receipt charged it. */
function packIsTheReceiptsOwn(row: BulkRow): boolean {
  const pack = rowPack(row);
  if (pack.kind !== 'pack' || pack.unit.toLowerCase() !== 'each') return false;
  const count = packCountFromLine(row.description);
  return count === null ? pack.size === 1 && packFromLine(row.description) === null : pack.size === count;
}

export function packIsPrinted(row: BulkRow): boolean {
  const printed = packFromLine(row.description);
  const pack = rowPack(row);
  return (
    printed !== null &&
    pack.kind === 'pack' &&
    pack.size === printed.size &&
    pack.unit.toLowerCase() === printed.unit
  );
}

/** The three ways a shop line is usually counted, offered as one-tap choices. */
export const COUNT_CHOICES: readonly string[] = ['kg', 'L', 'each'];

/**
 * How a row could be counted, from the pack PRINTED on its line: weight packs
 * by the kg, volume packs by the litre. Null when no pack is printed, or the
 * printed pack is a count ("8 PK") — that one is his call.
 *
 * An OFFER, put on rows only by his tap ("Count the 12 printed packs…"). The
 * printed "750G" is the evidence; nothing here comes from what a thing is called.
 */
export function countFromPrintedPack(row: BulkRow): string | null {
  if (!packIsPrinted(row)) return null;
  const unit = row.packUnit.trim().toLowerCase();
  if (unit === 'g' || unit === 'kg') return 'kg';
  if (unit === 'ml' || unit === 'cl' || unit === 'l') return 'L';
  return null;
}

/** His one tap: every ticked row with no count yet, and a printed weight or volume, gets it. */
export function countPrintedPacks(rows: readonly BulkRow[]): BulkRow[] {
  return rows.map((r) => {
    if (!r.include || r.stockUnit.trim() !== '') return r;
    const unit = countFromPrintedPack(r);
    return unit === null ? r : { ...r, stockUnit: unit };
  });
}

/** A recipe-card line with a quantity, whose ingredient isn't in his book yet. */
export interface CardLineToAdd {
  readonly read: string;
  readonly unit: string;
}

/**
 * One checklist row per new ingredient on a scanned RECIPE CARD.
 *
 * FOUND IN TESTING (16 Dec): a shepherd's pie card read perfectly, then left 6
 * of its 9 lines off the recipe — lamb, potatoes, stock — because none was in
 * his ingredients yet, and the only way on was to type each into Library and
 * scan again. The invoice already offers "add them all"; the card now does too.
 *
 * How it is counted comes from the unit the CARD measures it in, by physics
 * only: grams → kg, millilitres → L, a count → each. A spoon or a pint has no
 * agreed weight or volume per ingredient, so that row starts blank and asks.
 * No pack size — a recipe card says nothing about how it is bought.
 */
export function rowsFromCard(lines: readonly CardLineToAdd[]): BulkRow[] {
  const countAs = (unit: string): string => {
    const u = unit.trim().toLowerCase();
    if (u === 'g' || u === 'kg') return 'kg';
    if (u === 'ml' || u === 'cl' || u === 'l') return 'L';
    if (u === 'each') return 'each';
    return '';
  };
  const seen = new Set<string>();
  const rows: BulkRow[] = [];
  for (const line of lines) {
    // "onions, diced" is onions: the preparation belongs to the recipe, not the ingredient.
    const plain = (line.read.split(',')[0] ?? line.read).trim();
    if (plain === '') continue;
    const name = plain.charAt(0).toUpperCase() + plain.slice(1);
    if (seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    rows.push({
      description: line.read,
      include: true,
      name,
      stockUnit: countAs(line.unit),
      packSize: '',
      packUnit: '',
      articleCode: null,
      notFood: false,
    });
  }
  return rows;
}
