/**
 * Split a stated per-dish count off a dish name.
 *
 * A job sheet writes a dish as "10 x Full Irish" or "Vegetable Lasagne x 6" — a
 * COUNT and a NAME in one line. The scanner used to keep the whole string as the
 * recipe name, which did two wrong things at once: it created a recipe called
 * "10 x Full Irish" that could never match the "Full Irish" he already had (so
 * the library fragmented into a new recipe per headcount), and it threw the "10"
 * away, leaving the buffet split to divide the guest count evenly across the
 * breakfast dishes instead of using the counts the sheet actually stated.
 *
 * So the count comes off here, BEFORE the name is matched. This is reading what
 * is written, not inventing — Rule 8 is about absent values, and the number is
 * present. A dish with no "x N" beside it is returned untouched with a null
 * count, and the split derives its portions the way it always has.
 *
 * DELIBERATELY NARROW. It splits only on an explicit `N x` / `x N` pattern with a
 * whole number. A bare leading number, a range, or anything else is left in the
 * name — a dish called "7 Up float" is not seven of anything, and guessing that
 * it is would be the invention this whole feature refuses.
 */

export interface ParsedDish {
  /** The dish name with any stated count stripped off. */
  readonly name: string;
  /** The count the sheet stated for this dish, or null when it stated none. */
  readonly portions: number | null;
}

/** `[x×]` with a whole number, at the front ("10 x Name") or the back ("Name x 6"). */
export function parseDishQuantity(raw: string): ParsedDish {
  const text = raw.trim();

  // "10 x Full Irish", "10x Full Irish", "10 × Full Irish"
  const leading = text.match(/^(\d+)\s*[x×]\s+(.+)$/i);
  if (leading) {
    const portions = Number(leading[1]);
    const name = leading[2].trim();
    if (portions > 0 && name !== '') return { name, portions };
  }

  // "Vegetable Lasagne x 6", "Vegetable Lasagne x6"
  const trailing = text.match(/^(.+?)\s+[x×]\s*(\d+)$/i);
  if (trailing) {
    const portions = Number(trailing[2]);
    const name = trailing[1].trim();
    if (portions > 0 && name !== '') return { name, portions };
  }

  return { name: text, portions: null };
}

/**
 * A dish line with the words that are ABOUT the dish taken off its name.
 *
 * Job sheets write notes on the dish line itself: "Chicken Curry gluten free",
 * "Pancakes regular", "Small portion of Beef Bourguignon (majority wanted
 * curry)". Saved as written, every one of those became its own recipe — a
 * second "Pancakes", a "Chicken Curry Gluten Free" that never matches "Chicken
 * Curry" — and the note itself was lost inside a name nobody reads twice.
 *
 * So the note comes off and rides with the dish on the job instead:
 *
 *   "(...)" anywhere                       → note, the words inside the brackets
 *   "small portion of" / "few portions of" → note, at the front
 *   a trailing dietary or variant word     → note ("gluten free", "GF", "vegan",
 *                                            "regular"…), with any "-" or ","
 *                                            before it
 *
 * NOTHING IS DROPPED AND NOTHING IS REWORDED. Every word taken off the name is
 * in the note, as written; the name keeps the rest exactly. A line with no such
 * words comes back unchanged with a null note. This is vocabulary for reading a
 * line — like "ppl" and "pax" for a guest count — not a list of dishes.
 */
export interface DishWithNote {
  readonly name: string;
  readonly note: string | null;
}

const LEADING_NOTE = /^((?:a\s+)?(?:small|few|couple(?:\s+of)?)\s+portions?)(?:\s+of)?\s+/i;
const TRAILING_NOTE =
  /[\s,\-–]+(gluten[\s-]?free|dairy[\s-]?free|nut[\s-]?free|egg[\s-]?free|lactose[\s-]?free|gf|df|vegetarian|veggie|vegan|coeliac|celiac|halal|kosher|regular|normal|standard|plain)\s*$/i;

export function splitDishNote(raw: string): DishWithNote {
  let name = raw.trim().replace(/\s+/g, ' ');
  const notes: string[] = [];

  // Brackets first: "Beef Bourguignon (majority wanted curry)".
  name = name.replace(/\s*\(([^()]*)\)\s*/g, (_m, inner: string) => {
    if (inner.trim() !== '') notes.push(inner.trim());
    return ' ';
  });
  name = name.trim();

  const lead = LEADING_NOTE.exec(name);
  if (lead !== null && name.length > lead[0].length) {
    notes.unshift((lead[1] ?? '').trim());
    name = name.slice(lead[0].length).trim();
  }

  // Trailing words, possibly several ("Brownie gluten free vegan").
  const trailing: string[] = [];
  for (let m = TRAILING_NOTE.exec(name); m !== null; m = TRAILING_NOTE.exec(name)) {
    const rest = name.slice(0, m.index).trim();
    if (rest === '') break; // "Vegan" alone is the dish, not a note on nothing
    trailing.unshift((m[1] ?? '').trim());
    name = rest;
  }
  notes.push(...trailing);

  name = name.replace(/[\s,\-–]+$/, '').trim();
  if (name === '') return { name: raw.trim(), note: null };

  return { name, note: notes.length === 0 ? null : notes.join(', ') };
}
