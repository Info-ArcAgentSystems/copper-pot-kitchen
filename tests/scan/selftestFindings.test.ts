/**
 * What the scanner self-test found (16 Dec): every test document sent to the
 * LIVE scanner twice, and each answer run through the app's own code. Each
 * case below is the shape the scanner actually returned, cut down to what
 * matters — and each fix is pinned with the protection it must not weaken.
 */
import { describe, expect, it } from 'vitest';
import { reconcileReason, type InvoiceRead } from '../../src/scan/invoice';
import { hiddenOnThePage, readUntilItAddsUp } from '../../src/scan/invoiceRetry';
import { betterPage, bookingLinesLeftOut, dateFromHeader, headingsWithoutJobs, monthYearFromHeader, possiblyMissing, type PageRead, type SittingRead } from '../../src/scan/page';
import { validateInvoice } from '../../src/scan/parseImage';
import { reviewRecipeCard, type RecipeCardRead } from '../../src/scan/recipeCard';

const line = (description: string, euro: number | null) => ({
  description,
  quantity: 1,
  unit: null,
  lineTotalCents: euro === null ? null : Math.round(euro * 100),
});

const invoice = (over: Partial<InvoiceRead>): InvoiceRead => ({
  supplier: 'TEST',
  invoiceDate: null,
  foreignCurrency: null,
  lines: [],
  uncertain: [],
  ...over,
});

describe('a handwritten apostrophe can come back as a double quote', () => {
  it('reads DEC"26 as December 2026', () => {
    expect(monthYearFromHeader('PAUL - CATERING 19/20th DEC"26')).toEqual({ month: 12, year: 2026, days: [19, 20] });
    expect(dateFromHeader('SAT. 19TH', 'PAUL - CATERING 19/20th DEC"26')?.date).toBe('2026-12-19');
  });

  it('still never takes "DEC 26" alone as a year', () => {
    expect(monthYearFromHeader('Catering DEC 26')).toBeNull();
  });
});

describe('a heading with no booking is read again, and the fuller reading kept', () => {
  const sitting = (dayWritten: string): SittingRead =>
    ({
      dayWritten,
      serviceDate: null,
      serviceTime: null,
      timeWording: null,
      serviceType: null,
      guests: null,
      guestsWording: null,
      dishes: [],
      dietaries: [],
      notes: null,
      uncertain: [],
    }) as unknown as SittingRead;
  const siobhan = { customer: 'Siobhan', property: 'Harbour View Lodge', phone: null, sittings: [sitting('FRI 18TH'), sitting('MON 22ND')] };
  const mary = { customer: 'Mary', property: 'Tranquility House', phone: null, sittings: [sitting('SAT 19TH')] };

  // Run 1 as it came back live: Mary only in "unsure", her booking gone.
  const dropped: PageRead = { pageHeader: 'WEEKEND 18 - 22 DEC 2026', blocks: [siobhan], unplaced: [], uncertain: [{ field: 'blocks', saw: 'Mary - Tranquility House' }] };
  const whole: PageRead = { pageHeader: 'WEEKEND 18 - 22 DEC 2026', blocks: [siobhan, mary], unplaced: [], uncertain: [] };

  it('keeps the reading with every booking, whichever came first', () => {
    expect(headingsWithoutJobs(dropped)).toEqual(['Mary - Tranquility House']);
    expect(betterPage(dropped, whole)).toBe(whole);
    expect(betterPage(whole, dropped)).toBe(whole);
  });

  it('also re-reads when a booking came back as loose lines (live, 16 Dec)', () => {
    const loose: PageRead = {
      pageHeader: 'WEEKEND 18 - 22 DEC 2026',
      blocks: [siobhan],
      unplaced: ['Mary - Tranquility House', 'SAT 19TH 9.30AM 10PPL', '6 x Full Irish', '4 x Pancakes Gluten Free', 'Ring Siobhan re: wine order!!'],
      uncertain: [],
    };
    expect(bookingLinesLeftOut(loose)).toEqual(['SAT 19TH 9.30AM 10PPL']);
    expect(possiblyMissing(loose)).toBe(1);
    expect(betterPage(loose, whole)).toBe(whole);
  });

  it('a stray note with no day is not a missing booking', () => {
    const note: PageRead = { ...whole, unplaced: ['Ring Siobhan re: wine order!!'] };
    expect(possiblyMissing(note)).toBe(0);
  });

  it('keeps the first reading when the second is no better', () => {
    const again: PageRead = { ...dropped };
    expect(betterPage(dropped, again)).toBe(dropped);
  });
});

describe('a wholesale invoice adds VAT on top of its lines', () => {
  // As read live: lines ex VAT, the gross printed twice, the net once.
  const raw = {
    read: {
      supplier: 'SHANNON VALLEY WHOLESALE (TEST)',
      totalsPrinted: [
        { label: 'Goods total (ex VAT)', amount: 263.67 },
        { label: 'INVOICE TOTAL EUR', amount: 268.61 },
        { label: 'AMOUNT DUE', amount: 268.61 },
      ],
      currencyPrinted: 'EUR',
      lines: [
        { description: 'CHICKEN FILLETS 5KG', quantity: 2, lineTotalPrinted: 65 },
        { description: 'OLIVE OIL 5L', quantity: 1, lineTotalPrinted: 177.19 },
        { description: 'BLUE ROLL 6PK', quantity: 1, lineTotalPrinted: 21.48, isFood: false },
      ],
      uncertain: [],
    },
  };

  it('is accepted when its lines add up to the total labelled before VAT', () => {
    const r = validateInvoice(raw);
    if (r.kind !== 'read') throw new Error('should read');
    expect(r.read.beforeVatTotalsCents).toEqual([26367]);
    expect(reconcileReason(r.read)).toBeNull();
  });

  it('still refuses lines that match no total at all', () => {
    const r = validateInvoice({ read: { ...raw.read, lines: [{ description: 'X', quantity: 1, lineTotalPrinted: 263.17 }] } });
    if (r.kind !== 'read') throw new Error('should read');
    expect(reconcileReason(r.read)).toMatch(/add up to €263\.17/);
  });

  it('keeps the 11 Dec protection: a misread grand total is still not trusted', () => {
    // Aldi: €136.39 printed four times, misread once as €136.09. Lines misread to
    // €136.09 must not pass — and none of those totals is labelled before VAT.
    const read = invoice({
      lines: [line('MISREAD', 136.09)],
      printedTotalsCents: [13639, 13609, 13639, 13639, 13639],
      beforeVatTotalsCents: [],
    });
    expect(reconcileReason(read)).not.toBeNull();
  });

  it('never takes a "net" figure larger than the total due', () => {
    const read = invoice({
      lines: [line('X', 300)],
      printedTotalsCents: [26861, 26861],
      beforeVatTotalsCents: [30000],
    });
    expect(reconcileReason(read)).not.toBeNull();
  });
});

describe('a price the scanner says it cannot see', () => {
  // As read live: the stained line blank, and named in uncertain.
  const stained = invoice({
    lines: [line('TOMATOES VINE 500G', 2.29), line('CHICKEN THIGHS 1KG', null), line('FETA 200G', 2.59)],
    printedTotalsCents: [1037],
    uncertain: [{ field: 'lineTotalPrinted for CHICKEN THIGHS 1KG', saw: 'price obscured' }],
  });

  it('goes straight to him — no re-reading for a figure no reading can see', async () => {
    let reads = 0;
    const settled = await readUntilItAddsUp(async () => {
      reads += 1;
      return { kind: 'read', read: stained };
    });
    expect(reads).toBe(1);
    expect(settled.kind).toBe('refused');
    if (settled.kind === 'refused') expect(settled.closest).toBe(stained);
  });

  it('also when the scanner names the line by position (live, 17 Dec)', () => {
    const byPosition = invoice({ ...stained, uncertain: [{ field: 'lines[3].lineTotalPrinted', saw: 'Price obscured by a black mark' }] });
    expect(hiddenOnThePage(byPosition)).toBe(true);
  });

  it('one "obscured" note never excuses two blank prices', () => {
    const two = invoice({
      lines: [line('TOMATOES VINE 500G', 1), line('CHICKEN THIGHS 1KG', null), line('FETA 200G', null)],
      printedTotalsCents: [500],
      uncertain: [{ field: 'lines[1].lineTotalPrinted', saw: 'price obscured' }],
    });
    expect(hiddenOnThePage(two)).toBe(false);
  });

  it('a note that says nothing about the price being hidden does not count', () => {
    const vague = invoice({ ...stained, uncertain: [{ field: 'lines[3].lineTotalPrinted', saw: 'unsure' }] });
    expect(hiddenOnThePage(vague)).toBe(false);
  });

  it('still re-reads a blank price the scanner did NOT explain', async () => {
    const unexplained = invoice({ ...stained, uncertain: [] });
    expect(hiddenOnThePage(unexplained)).toBe(false);
    let reads = 0;
    await readUntilItAddsUp(async () => {
      reads += 1;
      return { kind: 'read', read: unexplained };
    });
    expect(reads).toBe(3);
  });
});

describe('"Makes 1 loaf" is one batch, not one portion', () => {
  const card = (portionsPerBatch: number | null, batchUnit: string | null): RecipeCardRead =>
    ({ name: "Mam's Brown Bread", course: null, yieldType: 'batch', portionsPerBatch, batchUnit, components: [], method: null, uncertain: [] }) as RecipeCardRead;

  it('asks how many portions one loaf makes, as read live in round 2', () => {
    const rev = reviewRecipeCard(card(1, 'loaf'), { ingredients: [] });
    expect(rev.portionsPerBatch).toBeNull();
    expect(rev.gaps.find((g) => g.field === 'portionsPerBatch')?.label).toBe('How many portions does one loaf make?');
  });

  it('keeps a real portion count', () => {
    const rev = reviewRecipeCard(card(12, 'loaf'), { ingredients: [] });
    expect(rev.portionsPerBatch).toBe(12);
    expect(rev.gaps.some((g) => g.field === 'portionsPerBatch')).toBe(false);
  });
});

describe('a line that prints its size is never told it has no unit', () => {
  it('names the size it prints, and the ingredient it was matched to', async () => {
    const { unitlessLineNote } = await import('../../src/scan/invoice');
    expect(unitlessLineNote('GARLIC PEELED 1KG', 'Garlic', 'each')).toBe(
      '"GARLIC PEELED 1KG" comes in 1KG on the receipt, but your Garlic is counted each. Change how it is counted in Ingredients, or enter this price by hand.',
    );
    expect(unitlessLineNote('GARLIC', 'Garlic', 'kg')).toMatch(/has no unit on the receipt/);
  });
});

describe('a serious allergy on a sheet is said loudly', () => {
  it('picks out the wording that sounds serious', async () => {
    const { soundsSerious } = await import('../../src/scan/jobDraft');
    expect(soundsSerious('1 x severe nut allergy – EpiPen!')).toBe(true);
    expect(soundsSerious('anaphylactic to shellfish')).toBe(true);
    expect(soundsSerious('one coeliac')).toBe(true);
    expect(soundsSerious("a couple who don't eat pork")).toBe(false);
    expect(soundsSerious('2 vegetarians')).toBe(false);
    expect(soundsSerious(null)).toBe(false);
  });
});

describe('the wrong page in the wrong scanner is refused', () => {
  it('a receipt scanned as a recipe card is refused, and pointed at Invoice', async () => {
    const { validateRecipeCard } = await import('../../src/scan/parseImage');
    const r = validateRecipeCard({
      read: { documentKind: 'other', documentLooksLike: 'a shop receipt', name: null, course: null, yieldType: null, portionsPerBatch: null, batchUnit: null, components: [], method: null, uncertain: [] },
    });
    expect(r.kind).toBe('unresolved');
    if (r.kind === 'unresolved') {
      expect(r.reason).toBe('This doesn’t look like a recipe card — it looks like a shop receipt. Nothing was read from it. Scan it under Invoice.');
    }
  });

  it('a menu scanned as a job sheet, and a recipe as a menu, are refused too', async () => {
    const { validatePage, validateMenu } = await import('../../src/scan/parseImage');
    const page = validatePage({ read: { documentKind: 'other', documentLooksLike: 'a Christmas party menu', pageHeader: null, blocks: [], unplaced: [], uncertain: [] } });
    expect(page.kind === 'unresolved' && page.reason).toMatch(/looks like a Christmas party menu.*Scan it under Menu\./);
    const menu = validateMenu({ read: { documentKind: 'other', documentLooksLike: 'a handwritten recipe card', dishes: [], uncertain: [] } });
    expect(menu.kind === 'unresolved' && menu.reason).toMatch(/Scan it under Recipe card\./);
  });

  it('the right page, and a reply from before the scanner said what the page is, still read', async () => {
    const { validateRecipeCard, validateMenu } = await import('../../src/scan/parseImage');
    expect(validateMenu({ read: { documentKind: 'menu', documentLooksLike: null, dishes: ['Prawn Cocktail'], uncertain: [] } }).kind).toBe('read');
    expect(validateMenu({ read: { dishes: ['Prawn Cocktail'], uncertain: [] } }).kind).toBe('read');
    expect(validateRecipeCard({ read: { name: 'Shepherd’s Pie', course: 'main', yieldType: 'batch', portionsPerBatch: 8, batchUnit: null, components: [{ name: 'lamb mince', qty: 1, unit: 'kg' }], method: null, uncertain: [] } }).kind).toBe('read');
  });

  it('backstop: no name, no method, no quantity is not a recipe — as read live (17 Dec)', async () => {
    const { notARecipeReason } = await import('../../src/scan/recipeCard');
    const groceries = { name: null, course: null, yieldType: null, portionsPerBatch: null, batchUnit: null, method: null, uncertain: [],
      components: ['MILK SEMI SKIMMED 2L', 'CHEDDAR MATURE 400G', 'BACON BACK 300G'].map((name) => ({ name, qty: null, unit: null })) } as unknown as RecipeCardRead;
    expect(notARecipeReason(groceries)).toMatch(/doesn’t look like a recipe card/);
    // A real card with only a name, or only quantities, is never refused.
    expect(notARecipeReason({ ...groceries, name: "Mam's Brown Bread" })).toBeNull();
    expect(notARecipeReason({ ...groceries, components: [{ name: 'flour', qty: 450, unit: 'g' }] })).toBeNull();
  });
});
