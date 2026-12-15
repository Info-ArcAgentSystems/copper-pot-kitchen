/**
 * A PACK SIZE THE RECEIPT PRINTS ON THE LINE ITSELF — "RASPBERRIES 125G".
 *
 * Read by this code, character by character — never by the model. The receipt
 * states the size of the pack he bought; this only finds where it says so. The
 * result is OFFERED to him ("The receipt says 125 g — use it as the pack
 * size?"), never written by itself.
 *
 * It says nothing — null — whenever the line is not one plain size:
 *
 *   "STRAWBERRY"            no size printed
 *   "COKE 6X330ML"          a multipack: is the pack 330 ml or 6 of them?
 *   "TOMATOES 400G 4PK"     the same question, written another way
 *   "CHICKEN 1KG 500G"      two sizes: which is the pack?
 *
 * Silence is the honest answer for all of those. A wrong pack size is a wrong
 * price in every recipe that uses the ingredient.
 *
 * Units are the ones `units.ts` converts (g, kg, ml, cl, l), so anything this
 * offers can actually be priced. Pure: no React, no Supabase.
 */

export type LinePackUnit = 'g' | 'kg' | 'ml' | 'cl' | 'l';

export interface LinePack {
  readonly size: number;
  readonly unit: LinePackUnit;
  /** Exactly as printed, for the sentence that quotes it back. */
  readonly said: string;
}

const SPELLINGS: Readonly<Record<string, LinePackUnit>> = {
  g: 'g',
  gr: 'g',
  grm: 'g',
  gram: 'g',
  grams: 'g',
  kg: 'kg',
  kgs: 'kg',
  ml: 'ml',
  cl: 'cl',
  l: 'l',
  lt: 'l',
  ltr: 'l',
  litre: 'l',
  litres: 'l',
  liter: 'l',
  liters: 'l',
};

/** A number glued to (or spaced from) a unit, not part of a longer word or number. */
const SIZE = /(?<![\p{L}\p{N}.,])(\d+(?:[.,]\d+)?)\s?([a-z]+)(?![\p{L}\p{N}])/giu;

/** "6X330ML", "2 x 2L", "6×500ml" — a count of packs. */
const MULTIPACK = /\d\s*[x×*]\s*\d/i;

/** "4PK", "6 PACK", "12PCK" — a count written after the size. */
const PACK_COUNT = /(?<![\p{L}\p{N}])\d+\s?(?:pk|pck|pack|packs)(?![\p{L}\p{N}])/iu;

/**
 * A container word printed glued to its size — "TUB250G", "BTL1L". Only these
 * words are unglued, so an ordinary word ending in a digit is still not a size.
 */
const GLUED = /(?<![\p{L}\p{N}])(tub|bag|btl|bottle|jar|pkt|box|can|tin|tray|pot|tube|ctn)(?=\d)/giu;

export function packFromLine(printed: string): LinePack | null {
  const description = printed.replace(GLUED, '$1 ');
  if (MULTIPACK.test(description) || PACK_COUNT.test(description)) return null;

  const found: LinePack[] = [];
  for (const m of description.matchAll(SIZE)) {
    const unit = SPELLINGS[(m[2] ?? '').toLowerCase()];
    if (unit === undefined) continue;
    const size = Number((m[1] ?? '').replace(',', '.'));
    if (!Number.isFinite(size) || size <= 0) return null;
    found.push({ size, unit, said: m[0] });
  }

  return found.length === 1 ? (found[0] ?? null) : null;
}

/**
 * A COUNT of items in the pack the line prints — "BUNS SEEDED 6PK" → 6,
 * "DINNER ROLL 8 PK" → 8. Null when no count is printed, or when the line also
 * prints a size or a multipack (which is the pack then?).
 */
export function packCountFromLine(description: string): number | null {
  if (MULTIPACK.test(description)) return null;
  const counts = [...description.matchAll(/(?<![\p{L}\p{N}])(\d+)\s?(?:pk|pck|pack|packs)(?![\p{L}\p{N}])/giu)];
  if (counts.length !== 1) return null;
  const n = Number(counts[0]?.[1]);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/**
 * Whether ONE item bought on this line is ONE of the ingredient's packs —
 * decided from evidence, never assumed:
 *
 *   - the line prints a size, and it is the ingredient's pack ("RASPBERRIES
 *     125G" against a 125 g pack);
 *   - the line prints a count, and it is the ingredient's pack ("BUNS SEEDED
 *     6PK" against a pack of 6 each);
 *   - the ingredient is counted one item at a time (a pack of 1 each) and the
 *     line prints no size or count — the receipt charges per item, and so does
 *     the ingredient.
 *
 * FOUND LIVE (11 Dec): without this, every new ingredient created from a
 * receipt asked again, line by line, "is each one one of your packs?" — about
 * a size the line had just printed.
 */
export function oneItemIsOnePack(
  description: string,
  pack: { readonly size: number; readonly unit: string },
): boolean {
  const unit = pack.unit.trim().toLowerCase();
  const size = packFromLine(description);
  if (size !== null) return size.unit === unit && size.size === pack.size;
  const count = packCountFromLine(description);
  if (count !== null) return unit === 'each' && count === pack.size;
  return unit === 'each' && pack.size === 1;
}
