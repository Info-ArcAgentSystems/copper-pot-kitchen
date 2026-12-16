/**
 * Reviewing a photographed supplier invoice.
 *
 * PURE. The line this file exists to hold: **the model reads two numbers off the
 * page, and `engine/costing.ts` divides them.**
 *
 * An invoice reads "5 kg — €45.00", and the useful figure is €9.00 a kilo.
 * Working that out is precisely the sort of helpful arithmetic a model performs
 * and occasionally gets wrong, and a wrong price here does not announce itself:
 * it propagates into every recipe using the ingredient and surfaces as a
 * plausible margin on a screen the owner trusts.
 *
 * So `InvoiceRead` has NO price-per-pack field. Not an optional one, not a
 * nullable one — none. A field a model could fill by dividing is a field it will
 * fill by dividing, and `tests/scan/invoice.test.ts` asserts the type stays that
 * way.
 *
 * Ingredients are MATCHED, never created, through the shared
 * `engine/nameMatch.ts`.
 */

import { pricePerPackFromInvoice, type InvoicePrice } from '../engine/costing';
import { matchByName } from '../engine/nameMatch';
import type { Cents, Ingredient, StockUnit, Supplier } from '../engine/types';
import type { Gap, Resolved } from './jobSheet';
import { oneItemIsOnePack, packFromLine } from './packFromLine';

/**
 * What the model reported, as printed on the page.
 *
 * Note what is absent: any per-unit or per-pack price. See the file comment.
 */
export interface InvoiceRead {
  readonly supplier: string | null;
  readonly invoiceDate: string | null;
  /**
   * The currency printed on the page when it is NOT the euro — "£", "GBP".
   * Null for a euro page, and for a page that prints no currency at all (an
   * Irish receipt usually prints none; the app has always read those as euro).
   *
   * When set, every `lineTotalCents` is null: his prices are in euro, and a
   * sterling figure stored as euro is a wrong price that looks right. Turning
   * one into the other needs an exchange rate, which is not on the page.
   */
  readonly foreignCurrency: string | null;
  /**
   * True when the page PRINTS the euro ("€", "EUR"). A receipt never mixes
   * currencies, so a piece that shows EUR outweighs a piece that claims
   * another — see `mergeInvoicePages`.
   */
  readonly euroPrinted?: boolean;
  /** Which model read it — shown with a refusal, so a fallback is visible. */
  readonly readBy?: string | null;
  /**
   * What the page looks like when it is NOT an invoice or receipt — "a
   * handwritten list of bookings" — as the model described it. Null when it is
   * one, or when the model did not say (an older function).
   */
  readonly notAnInvoice?: string | null;
  /**
   * Every total figure printed on the page (total, goods, subtotal), in cents —
   * what the lines are checked against. Empty when none was read.
   */
  readonly printedTotalsCents?: readonly number[];
  /**
   * The totals printed with a BEFORE-VAT label ("Goods total (ex VAT)", "Nett
   * total", "Sub total"). See `beforeVatTotals` for why they are kept apart.
   */
  readonly beforeVatTotalsCents?: readonly number[];
  /** The item count the receipt prints ("69 Items"), when it prints one. */
  readonly printedItemCount?: number | null;
  readonly lines: readonly {
    readonly description: string;
    /** How much was delivered, as printed. Null when unreadable. */
    readonly quantity: number | null;
    /** The unit on the invoice — not necessarily the owner's pack unit. */
    readonly unit: string | null;
    /**
     * The line total IN CENTS, already converted at the parse boundary.
     *
     * Named for its unit on purpose. The field it comes from is
     * `lineTotalPrinted` — euros as they appear on the page — and the whole
     * defect this rename closes was a scale ambiguity nobody could see in a name
     * like `lineTotal`.
     */
    readonly lineTotalCents: number | null;
    /**
     * The total as printed, with its currency — "£6.45" — on a foreign-currency
     * page only, so he still sees what he paid. Shown, never priced.
     */
    readonly printedForeign?: string | null;
    /**
     * On a foreign receipt only: the printed figure in that currency's minor
     * units, used ONLY to check the lines against the receipt's own total.
     * Never priced — `lineTotalCents` stays null.
     */
    readonly foreignCheckCents?: number | null;
    /** The shop's product code printed before the line ("340814"), when it prints one. */
    readonly articleCode?: string | null;
    /**
     * False when the scanner says the line is not food (cleaning, bags…): left
     * out of "Add all" by default, one tap to include. Null otherwise.
     */
    readonly food?: boolean | null;
  }[];
  readonly uncertain: readonly { readonly field: string; readonly saw: string | null }[];
}

/**
 * A line on a receipt printed in another currency. Nothing is priced from it;
 * the ingredient can still be added from its name.
 */
export interface ForeignCurrency {
  readonly kind: 'foreign_currency';
  readonly currency: string;
}

/**
 * The pages of one multi-page invoice (a PDF receipt), read one at a time, as
 * one read. Lines in page order. The supplier and date are the first page's
 * that has one — and a date two pages disagree on is null, named in uncertain.
 * One page in another currency makes the whole receipt foreign: a mixed-currency
 * receipt pricing half its lines is worse than pricing none.
 */
export function mergeInvoicePages(pages: readonly InvoiceRead[]): InvoiceRead {
  const dates = [...new Set(pages.map((p) => p.invoiceDate).filter((d): d is string => d !== null))];
  /*
   * FOUND LIVE (11 Dec): an Aldi receipt read in 7 pieces — "EUR" printed at the
   * top and on the total — came back as £ because ONE piece claimed it. A
   * receipt is in one currency; a piece that prints EUR settles it.
   */
  const euroPrinted = pages.some((p) => p.euroPrinted === true);
  const foreign = euroPrinted ? null : (pages.map((p) => p.foreignCurrency).find((c) => c !== null) ?? null);
  return {
    supplier: pages.map((p) => p.supplier).find((s) => s !== null) ?? null,
    invoiceDate: dates.length === 1 ? (dates[0] ?? null) : null,
    foreignCurrency: foreign,
    euroPrinted,
    readBy: pages.map((p) => p.readBy ?? null).find((m) => m !== null) ?? null,
    // Only when EVERY page says so — a receipt's terms-and-conditions page is not
    // a reason to refuse the receipt.
    notAnInvoice: pages.every((p) => (p.notAnInvoice ?? null) !== null)
      ? (pages[0]?.notAnInvoice ?? null)
      : null,
    printedTotalsCents: pages.flatMap((p) => p.printedTotalsCents ?? []),
    beforeVatTotalsCents: pages.flatMap((p) => p.beforeVatTotalsCents ?? []),
    printedItemCount: pages.map((p) => p.printedItemCount ?? null).find((n) => n !== null) ?? null,
    lines: pages.flatMap((p) =>
      foreign === null && p.foreignCurrency !== null
        ? // A piece that wrongly claimed another currency, on a euro receipt:
          // its figures were kept for checking; they are euro after all.
          p.lines.map((l) => ({ ...l, lineTotalCents: l.foreignCheckCents ?? null, printedForeign: null, foreignCheckCents: null }))
        : foreign !== null && p.foreignCurrency === null
        ? p.lines.map((l) => ({
            ...l,
            lineTotalCents: null,
            printedForeign: l.lineTotalCents === null ? null : (l.lineTotalCents / 100).toFixed(2),
            foreignCheckCents: l.lineTotalCents,
          }))
        : p.lines,
    ),
    uncertain: [
      ...pages.flatMap((p) => p.uncertain),
      ...(dates.length > 1 ? [{ field: 'invoiceDate', saw: dates.join(' / ') }] : []),
    ],
  };
}

/**
 * Why this read is not an invoice at all — or null when it is one.
 *
 * FOUND LIVE: the job sheet, photographed into the invoice scanner, came back
 * as four "lines" (one per booking), the properties as the supplier, and an
 * "Add all 4 new lines as ingredients" button. One tap put bookings into his
 * ingredient book. Refused before review, so nothing is offered:
 *
 *   - the model said the page is something else, or
 *   - not ONE line has a quantity or a price. An invoice is lines with figures;
 *     a page of names with none is not one, whatever it is.
 */
export function notAnInvoiceReason(read: InvoiceRead): string | null {
  const said = read.notAnInvoice ?? null;
  if (said !== null) {
    return `This doesn’t look like an invoice or receipt — it looks like ${said}. Nothing was read from it.`;
  }
  if (read.lines.length === 0) {
    return 'No lines were read off this page, so there is nothing to price. Nothing was read from it.';
  }
  const anyFigure = read.lines.some(
    (l) =>
      l.quantity !== null ||
      l.lineTotalCents !== null ||
      (l.printedForeign !== undefined && l.printedForeign !== null),
  );
  return anyFigure
    ? null
    : 'Not one line on this page has a quantity or a price, so it doesn’t look like an invoice or receipt. Nothing was read from it — if it is a receipt, try a sharper photo.';
}

/**
 * Why this read's lines can't be trusted — or null when they add up.
 *
 * FOUND LIVE: an Aldi receipt photographed from a WhatsApp copy, scanned twice,
 * came back as two DIFFERENT confident lists — ham at €9.99 then €3.99, a
 * "SALSA" and a "MINCE BEEF 5%" that are not on the receipt at all, mince at
 * €8.49 where it prints €5.89. Every line looked like a reading. Nothing on a
 * single line can tell a misread from a read.
 *
 * The receipt can. It prints its own total, and every line must add up to it.
 * So no price, no ingredient and no supplier is taken from a read whose lines
 * do not sum EXACTLY to a total printed on the page. One misread line, one
 * skipped line, one invented line — the sum is off and the whole read is
 * refused. A guess cannot pass this; only a correct reading can.
 *
 * Not applied to a foreign-currency receipt: nothing is priced from it anyway.
 */
export function reconcileReason(read: InvoiceRead): string | null {
  // A foreign receipt is checked too, in its own currency — its items are still
  // offered as ingredients, and a misread name is as wrong as a misread price.
  // FOUND LIVE: skipping it let a VAT letter "E", taken for a currency, wave a
  // misread receipt straight past the check.
  const foreign = read.foreignCurrency !== null;
  const figure = (l: InvoiceRead['lines'][number]): number | null =>
    foreign ? (l.foreignCheckCents ?? null) : l.lineTotalCents;
  const money = (cents: number): string =>
    foreign ? `${read.foreignCurrency ?? ''}${(cents / 100).toFixed(2)}` : euro(cents);
  const totals = [...trustedTotals(read.printedTotalsCents ?? []), ...beforeVatTotals(read)];
  if (totals.length === 0) {
    return 'No total was read off this receipt, so its lines can’t be checked against it — and an unchecked reading can be wrong without looking wrong. Nothing from it is used. Photograph it again with the total in the picture.';
  }
  const unread = read.lines.filter((l) => figure(l) === null).length;
  if (unread > 0) {
    return `${unread} line${unread === 1 ? '' : 's'} had no price read, so the lines can’t be checked against the receipt’s total. Nothing from it is used. ${RETAKE}`;
  }
  const sum = read.lines.reduce((acc, l) => acc + (figure(l) ?? 0), 0);
  if (totals.includes(sum)) return itemCountReason(read);
  const printed = [...new Set(totals)].map(money).join(' / ');
  return `The ${read.lines.length} lines read add up to ${money(sum)}, but the receipt’s total is ${printed} — so at least one line was misread, missed or made up. Nothing from it is used. ${RETAKE}`;
}

/**
 * The printed totals a reading may be checked against.
 *
 * FOUND LIVE (11 Dec): an Aldi receipt prints its total five times (Goods,
 * Total EUR, Total, Card Sales…); one was read as €136.09 against four of
 * €136.39. Any of them was accepted — so lines misread to sum to the MISREAD
 * total would have passed. When the readings of the total disagree, only the
 * figure read most often counts. A supplier invoice's net and gross totals are
 * printed once each — a tie — and both still count.
 */
/**
 * The before-VAT totals a reading may ALSO be checked against.
 *
 * FOUND IN TESTING (16 Dec): a wholesale invoice lists its lines before VAT,
 * prints "Goods total (ex VAT) 263.67" once, then adds VAT and prints the
 * result twice ("Invoice total 268.61", "Amount due 268.61"). The most-read
 * total is the with-VAT one, the lines can never reach it, and a perfectly read
 * invoice was refused every time.
 *
 * Only a total the PAGE labels as before VAT counts here, and only when it is
 * smaller than every most-read total — a net figure is never above the gross.
 * The 11 Dec protection is untouched: a misread grand total is still not
 * trusted, because it carries no before-VAT label.
 */
export function beforeVatTotals(read: InvoiceRead): number[] {
  const trusted = trustedTotals(read.printedTotalsCents ?? []);
  const ceiling = trusted.length === 0 ? Infinity : Math.min(...trusted);
  return [...new Set(read.beforeVatTotalsCents ?? [])].filter((t) => t < ceiling);
}

/**
 * The note for a line priced in no unit against a pack that is not "each".
 *
 * FOUND IN TESTING (16 Dec): "GARLIC PEELED 1KG" was told it "has no unit on
 * the receipt" — with 1KG printed in its own name. When the line prints a size,
 * say what it prints, so he can see why it and his ingredient don't meet.
 */
export function unitlessLineNote(description: string, ingredientName: string | null, packUnit: string): string {
  const printed = packFromLine(description);
  return printed !== null
    ? `"${description}" comes in ${printed.said} on the receipt, but your ${ingredientName ?? 'ingredient'} is counted ${packUnit}. Change how it is counted in Ingredients, or enter this price by hand.`
    : `"${description}" has no unit on the receipt, and your pack is ${packUnit}. If each one is one of your packs, say so on its line; otherwise enter its price by hand.`;
}

export function trustedTotals(totals: readonly number[]): number[] {
  const counts = new Map<number, number>();
  for (const t of totals) counts.set(t, (counts.get(t) ?? 0) + 1);
  const most = Math.max(0, ...counts.values());
  return [...counts].filter(([, n]) => n === most).map(([t]) => t);
}

/**
 * A second, independent check when the receipt prints its item count
 * ("69 Items"): two misreads that cancel out in the total will not also match
 * the count. Skipped when any line is weighed (a quantity that isn't a whole
 * number), because a shop counts a bag of loose carrots as one item.
 */
function itemCountReason(read: InvoiceRead): string | null {
  const printed = read.printedItemCount ?? null;
  if (printed === null) return null;
  const counts = read.lines.map((l) => l.quantity ?? 1);
  if (counts.some((q) => !Number.isInteger(q))) return null;
  const items = counts.reduce((a, b) => a + b, 0);
  return items === printed
    ? null
    : `The lines add up to the total, but they make ${items} items and the receipt says ${printed}. Nothing from it is used. ${RETAKE}`;
}

const RETAKE =
  'Photograph it again closer and flat, with the receipt filling the picture — the original photo, not a WhatsApp copy, which loses the small print.';

const euro = (cents: number): string => `€${(cents / 100).toFixed(2)}`;

/**
 * Why a line carries no price.
 *
 * A STATE OF ITS OWN, and the reason it exists is a real defect: this case used
 * to borrow the engine's `unreadable`, so a line whose ingredient simply is not
 * in the owner's data reported "could not be read" — a sentence about the
 * PHOTOGRAPH. It sent two days chasing the camera, the model and the parser while
 * the numbers were being read perfectly and the ingredient book was empty.
 *
 * The engine's `InvoicePrice` is right not to model this. Not knowing an
 * ingredient is not a costing outcome; it is a fact about the owner's data, and
 * it belongs to the layer that does the matching. Borrowing a neighbouring state
 * because it happens to be reachable is how a message comes to describe the wrong
 * world.
 */
export interface NoIngredient {
  readonly kind: 'no_ingredient';
  /** Which resolution failed. Each reads differently and fixes differently. */
  readonly reason: 'new' | 'ambiguous' | 'missing';
}

/**
 * Two or more lines for ONE ingredient that work out to different pack prices.
 *
 * THE DEFECT THIS EXISTS FOR. A supermarket receipt read "JUICE ORANGE FC 2L" as
 * 2 L at €2.79 on one line and 4 L at €2.79 on the next. Against a 2 L pack those
 * price at €2.79 and €1.40, and the save loop wrote every priced line in turn —
 * so whichever came LAST silently became the price. Neither is saved now; the
 * receipt is what needs checking.
 */
export interface LinesDisagree {
  readonly kind: 'disagrees';
  readonly packPrices: readonly Cents[];
}

/** Every outcome a line can have: the engine's four, the unmatched case, and a disagreement. */
export type LinePrice = InvoicePrice | NoIngredient | LinesDisagree | ForeignCurrency;

/** The outcomes that need a sentence rather than a figure. */
export type UnpricedLine = Exclude<LinePrice, { kind: 'priced' }>;

export interface ReviewedLine {
  readonly description: string;
  /*
   * The line's numbers exactly as read, kept for DISPLAY whatever the outcome.
   * An unmatched line used to show its name and nothing else, so the one thing
   * he wants from a receipt — what he paid — was read and then hidden.
   */
  readonly quantity: number | null;
  readonly unit: string | null;
  readonly lineTotalCents: number | null;
  /** "£6.45" on a foreign-currency receipt; see `InvoiceRead`. */
  readonly printedForeign?: string | null;
  readonly ingredient: Resolved<Ingredient>;
  /** The engine's four outcomes, or `no_ingredient` when there was nothing to price. */
  readonly price: LinePrice;
  /** What is stored now, so a jump is visible BEFORE saving rather than after. */
  readonly previousPrice: Cents | null;
  /** The shop's product code on the line, when printed. */
  readonly articleCode?: string | null;
  /** False when the scanner said it isn't food. */
  readonly food?: boolean | null;
  /** How the ingredient was found: the supplier's product code, or the name. */
  readonly matchedBy?: 'code' | 'name';
}

export interface InvoiceOwnerData {
  readonly ingredients: readonly Ingredient[];
  readonly suppliers: readonly Supplier[];
}

export interface NewIngredient {
  readonly what: 'ingredient';
  readonly read: string;
}

export interface InvoiceReview {
  readonly supplier: Resolved<Supplier>;
  readonly invoiceDate: string | null;
  readonly lines: readonly ReviewedLine[];
  readonly gaps: readonly Gap[];
  readonly newThings: readonly NewIngredient[];
  /** Lines a person has to deal with by hand, in words. */
  readonly needsManualHandling: readonly string[];
  /** How many INGREDIENTS would have their price updated — not lines. */
  readonly priceableCount: number;
  readonly readyToSave: boolean;
}

function resolveIngredient(
  name: string,
  ingredients: readonly Ingredient[],
): Resolved<Ingredient> {
  const trimmed = name.trim();
  if (trimmed === '') return { kind: 'missing' };

  const matches = matchByName(ingredients, trimmed);

  if (matches.length === 0) return { kind: 'new', read: trimmed };
  if (matches.length > 1) {
    return { kind: 'ambiguous', read: trimmed, matches: matches.map((m) => m.name) };
  }

  return { kind: 'matched', record: matches[0] as Ingredient, read: trimmed };
}

function resolveSupplier(name: string | null, suppliers: readonly Supplier[]): Resolved<Supplier> {
  if (name === null || name.trim() === '') return { kind: 'missing' };

  const matches = matchByName(suppliers, name.trim());
  if (matches.length === 0) return { kind: 'new', read: name.trim() };
  if (matches.length > 1) {
    return { kind: 'ambiguous', read: name.trim(), matches: matches.map((m) => m.name) };
  }

  return { kind: 'matched', record: matches[0] as Supplier, read: name.trim() };
}

/**
 * `onePackEach` holds the descriptions of receipt lines the OWNER has said are
 * one of his packs per item — "1 × JUICE ORANGE FC 2L" is one 2 L pack.
 *
 * A shop receipt prints a count and no unit, and the engine rightly refuses to
 * price a count against a 2 L pack: nothing on the page says the item IS that
 * pack. His tap says so. The line is then restated in the pack's own unit —
 * quantity × pack size — and priced by the same engine function as every other
 * line, so the division still happens in exactly one place. Never applied
 * without his say-so, and never to a line that printed a unit of its own.
 */
export function reviewInvoice(
  read: InvoiceRead,
  owner: InvoiceOwnerData,
  onePackEach: ReadonlySet<string> = new Set(),
): InvoiceReview {
  const gaps: Gap[] = [];
  const newThings: NewIngredient[] = [];
  const needsManualHandling: string[] = [];
  const lines: ReviewedLine[] = [];

  /*
   * THE SUPPLIER FIRST, so its product codes can be matched before any name.
   * A code he has saved against an ingredient for this supplier IS that
   * ingredient — the shop's own identity for the pack, however the name prints.
   */
  const supplier = resolveSupplier(read.supplier, owner.suppliers);
  const supplierId = supplier.kind === 'matched' ? supplier.record.id : null;

  for (const line of read.lines) {
    const code = line.articleCode ?? null;
    const byCode =
      supplierId === null || code === null
        ? undefined
        : owner.ingredients.find((i) => i.supplierId === supplierId && i.supplierCode === code);
    const ingredient: Resolved<Ingredient> =
      byCode !== undefined
        ? { kind: 'matched', record: byCode, read: line.description }
        : resolveIngredient(line.description, owner.ingredients);

    if (ingredient.kind === 'new') {
      newThings.push({ what: 'ingredient', read: ingredient.read });
    }
    if (ingredient.kind === 'ambiguous') {
      gaps.push({
        field: `ingredient:${line.description}`,
        label: `"${line.description}" matches ${ingredient.matches.join(', ')} — which is it?`,
        saw: line.description,
      });
    }

    // No matched ingredient means no pack, and no pack means nothing to convert
    // into. Pricing it anyway would mean inventing the pack as well.
    //
    // It reports `no_ingredient`, NOT `unreadable`. The numbers on this line may
    // be perfectly legible; what is absent is the ingredient to price them
    // against, and saying otherwise points the owner at his camera.
    const pack = ingredient.kind === 'matched' ? ingredient.record.pack : null;
    // One item = one pack: his tap, or the evidence (`oneItemIsOnePack`), or
    // the supplier's own product code — the same code is the same pack.
    const asPacks =
      pack !== null &&
      line.unit === null &&
      line.quantity !== null &&
      (onePackEach.has(line.description) || byCode !== undefined || oneItemIsOnePack(line.description, pack));

    const price: LinePrice =
      read.foreignCurrency !== null && ingredient.kind === 'matched'
        ? { kind: 'foreign_currency', currency: read.foreignCurrency }
        : ingredient.kind === 'matched'
        ? pricePerPackFromInvoice(ingredient.record, {
            quantity: asPacks ? (line.quantity as number) * pack.size : line.quantity,
            unit: (asPacks ? pack.unit : (line.unit ?? '')) as StockUnit,
            lineTotal: line.lineTotalCents === null ? null : (line.lineTotalCents as Cents),
          })
        : { kind: 'no_ingredient', reason: ingredient.kind };

    if (price.kind === 'unconvertible') {
      // Surfaced in the owner's terms, naming BOTH units — the fix is either a
      // different pack size or a hand-entered price, and he cannot choose without
      // knowing what did not reconcile.
      needsManualHandling.push(
        price.invoiceUnit === ''
          ? unitlessLineNote(line.description, ingredient.kind === 'matched' ? ingredient.record.name : null, price.packUnit)
          : `"${line.description}" is invoiced in ${price.invoiceUnit} but stocked in ${price.packUnit} packs. Enter its price by hand.`,
      );
    }
    if (price.kind === 'no_pack') {
      needsManualHandling.push(
        `"${line.description}" has no pack size recorded, so a price per pack cannot be worked out. Set one in Ingredients${packFromLine(line.description) === null ? '' : ' — the line prints a size, and its own line says whether it can be used'}.`,
      );
    }
    if (price.kind === 'unreadable' && ingredient.kind === 'matched') {
      gaps.push({
        field: `line:${line.description}`,
        label: `Could not read the ${price.missing.join(' and ')} for "${line.description}".`,
        saw: read.uncertain.find((u) => u.field.includes(line.description))?.saw ?? null,
      });
    }

    lines.push({
      description: line.description,
      quantity: line.quantity,
      unit: line.unit,
      lineTotalCents: line.lineTotalCents,
      printedForeign: line.printedForeign ?? null,
      ingredient,
      price,
      previousPrice: ingredient.kind === 'matched' ? ingredient.record.pricePerPack : null,
      articleCode: code,
      food: line.food ?? null,
      ...(ingredient.kind === 'matched' ? { matchedBy: byCode !== undefined ? 'code' : 'name' } : {}),
    });
  }

  /*
   * ONE PRICE PER INGREDIENT. Lines that agree are the same price written more
   * than once, which is harmless; lines that disagree mean the receipt was read
   * inconsistently, and choosing between them would be a guess. All of that
   * ingredient's lines become `disagrees`, and none of them is saved.
   */
  const pricesFor = new Map<string, Set<number>>();
  for (const l of lines) {
    if (l.price.kind !== 'priced' || l.ingredient.kind !== 'matched') continue;
    const id = l.ingredient.record.id;
    const seen = pricesFor.get(id) ?? new Set<number>();
    seen.add(l.price.pricePerPack as number);
    pricesFor.set(id, seen);
  }

  const settled: ReviewedLine[] = lines.map((l) => {
    if (l.price.kind !== 'priced' || l.ingredient.kind !== 'matched') return l;
    const seen = pricesFor.get(l.ingredient.record.id);
    if (seen === undefined || seen.size < 2) return l;
    return {
      ...l,
      price: { kind: 'disagrees', packPrices: [...seen].sort((a, b) => b - a) as Cents[] },
    };
  });

  for (const [id, seen] of pricesFor) {
    if (seen.size < 2) continue;
    const name = settled.find((l) => l.ingredient.kind === 'matched' && l.ingredient.record.id === id);
    needsManualHandling.push(
      `The lines for "${name?.description ?? id}" work out to different prices per pack, so none of them is saved. Check the receipt and enter the price by hand.`,
    );
  }

  const priceableCount = new Set(
    settled
      .filter((l) => l.price.kind === 'priced' && l.ingredient.kind === 'matched')
      .map((l) => (l.ingredient.kind === 'matched' ? l.ingredient.record.id : '')),
  ).size;

  return {
    supplier,
    invoiceDate: read.invoiceDate,
    lines: settled,
    gaps,
    newThings,
    needsManualHandling,
    priceableCount,
    /*
     * Something must be priceable, and no gap may stand. A line needing hand
     * entry NO LONGER blocks the rest: it is listed, and it is simply not saved.
     * Blocking made a receipt with one unpacked item save nothing at all — and
     * on a first receipt, where most items are new, that was every receipt.
     * Skipping writes nothing wrong; only a priced line is ever written.
     */
    readyToSave: gaps.length === 0 && priceableCount > 0,
  };
}
