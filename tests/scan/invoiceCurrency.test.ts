/**
 * A receipt in sterling.
 *
 * THE BUG THIS FILE EXISTS FOR. Paul's Tesco receipts are in £. The parser
 * stripped "£" as notation, so £6.45 became 645 cents — €6.45, a wrong price
 * that looks right, saved into every recipe using the ingredient. Now a foreign
 * receipt prices nothing, says why, and still shows what was paid.
 */
import { describe, expect, it } from 'vitest';
import { foreignCurrencyOf, validateInvoice } from '../../src/scan/parseImage';
import { mergeInvoicePages, notAnInvoiceReason, reviewInvoice, type InvoiceRead } from '../../src/scan/invoice';
import { groupWorking, groupLines, lineNote } from '../../src/ui/invoiceView';
import type { Cents, Ingredient, IngredientId, KitchenId } from '../../src/engine/types';

const reply = (over: Record<string, unknown>, lines: Record<string, unknown>[]): unknown => ({
  read: { supplier: 'Tesco', invoiceDate: '2026-11-20', uncertain: [], lines, ...over },
});

const read = (r: unknown): InvoiceRead => {
  const out = validateInvoice(r);
  if (out.kind !== 'read') throw new Error('expected a read');
  return out.read;
};

describe('foreignCurrencyOf', () => {
  it('reads what was printed — euro and nothing are euro, anything else is foreign', () => {
    expect(foreignCurrencyOf('€', [])).toBeNull();
    expect(foreignCurrencyOf('EUR', [])).toBeNull();
    expect(foreignCurrencyOf(null, [])).toBeNull();
    expect(foreignCurrencyOf('£', [])).toBe('£');
    expect(foreignCurrencyOf('GBP', [])).toBe('GBP');
  });

  it('catches a pound sign on a quoted line total when no currency was copied', () => {
    expect(foreignCurrencyOf(null, [{ lineTotalPrinted: '£6.45' }])).toBe('£');
    expect(foreignCurrencyOf(null, [{ lineTotalPrinted: '€6.45' }])).toBeNull();
  });
});

describe('a sterling receipt prices nothing and shows what was paid', () => {
  const r = read(
    reply({ currencyPrinted: '£' }, [
      { description: 'Butter 250g', quantity: 1, unit: null, lineTotalPrinted: 6.45 },
      { description: 'Butter 250g', quantity: 1, unit: null, lineTotalPrinted: '£6.45' },
    ]),
  );

  it('stores no line total in cents, and keeps the printed figure', () => {
    expect(r.foreignCurrency).toBe('£');
    expect(r.lines.map((l) => l.lineTotalCents)).toEqual([null, null]);
    expect(r.lines.map((l) => l.printedForeign)).toEqual(['£ 6.45', '£6.45']);
  });

  it('says why on a matched line, instead of "could not read"', () => {
    const butter: Ingredient = {
      id: 'i1' as IngredientId, kitchenId: 'k1' as KitchenId, name: 'Butter 250g',
      stockUnit: 'g', pack: { size: 250, unit: 'g', assumed: false }, pricePerPack: 300 as Cents,
    } as unknown as Ingredient;
    const review = reviewInvoice(r, { ingredients: [butter], suppliers: [] });
    expect(review.lines.every((l) => l.price.kind === 'foreign_currency')).toBe(true);
    expect(review.gaps).toEqual([]);
    expect(review.priceableCount).toBe(0);
    expect(review.readyToSave).toBe(false);
    const p = review.lines[0]?.price;
    if (p === undefined || p.kind === 'priced') throw new Error('expected unpriced');
    expect(lineNote(p)).toContain('in £');
    expect(groupWorking(groupLines(review.lines)[0]!)).toBe('1 · £ 6.45 + 1 · £6.45');
  });
});

describe('a euro receipt is unchanged', () => {
  it('still turns €45.00 into 4500 cents', () => {
    const r = read(reply({ currencyPrinted: '€' }, [{ description: 'Flour', quantity: 5, unit: 'kg', lineTotalPrinted: '€45.00' }]));
    expect(r.foreignCurrency).toBeNull();
    expect(r.lines[0]?.lineTotalCents).toBe(4500);
  });

  it('reads a page that prints no currency as euro, as before', () => {
    const r = read(reply({}, [{ description: 'Flour', quantity: 5, unit: 'kg', lineTotalPrinted: 45 }]));
    expect(r.lines[0]?.lineTotalCents).toBe(4500);
  });
});

describe('mergeInvoicePages — a PDF receipt read page by page', () => {
  const page = (over: Partial<InvoiceRead>): InvoiceRead => ({
    supplier: null, invoiceDate: null, foreignCurrency: null, lines: [], uncertain: [], ...over,
  });

  it('keeps every line in page order, the first supplier, and an agreed date', () => {
    const m = mergeInvoicePages([
      page({ supplier: 'Aldi', invoiceDate: '2026-11-20', lines: [{ description: 'Milk', quantity: 1, unit: null, lineTotalCents: 109 }] }),
      page({ invoiceDate: '2026-11-20', lines: [{ description: 'Eggs', quantity: 1, unit: null, lineTotalCents: 329 }] }),
    ]);
    expect(m.supplier).toBe('Aldi');
    expect(m.invoiceDate).toBe('2026-11-20');
    expect(m.lines.map((l) => l.description)).toEqual(['Milk', 'Eggs']);
  });

  it('refuses a date the pages disagree on, and says so', () => {
    const m = mergeInvoicePages([page({ invoiceDate: '2026-11-20' }), page({ invoiceDate: '2026-11-21' })]);
    expect(m.invoiceDate).toBeNull();
    expect(m.uncertain).toContainEqual({ field: 'invoiceDate', saw: '2026-11-20 / 2026-11-21' });
  });

  it('one sterling page makes the whole receipt priced in nothing', () => {
    const m = mergeInvoicePages([
      page({ lines: [{ description: 'Milk', quantity: 1, unit: null, lineTotalCents: 109 }] }),
      page({ foreignCurrency: '£', lines: [{ description: 'Eggs', quantity: 1, unit: null, lineTotalCents: null, printedForeign: '£3.29' }] }),
    ]);
    expect(m.foreignCurrency).toBe('£');
    expect(m.lines.map((l) => l.lineTotalCents)).toEqual([null, null]);
  });
});

describe('notAnInvoiceReason — a job sheet in the invoice scanner offers nothing', () => {
  const base: InvoiceRead = { supplier: null, invoiceDate: null, foreignCurrency: null, lines: [], uncertain: [] };

  it('refuses the live case: four bookings as lines, no figures on any', () => {
    const r = read(
      reply({ supplier: 'Pandoras Cottage, Tranquility House' }, [
        { description: 'Fri. 20th at 7:30pm for 13 ppl - BBQ', quantity: null, unit: null, lineTotalPrinted: null },
        { description: 'Sun. 22nd at 10am for 16 ppl - 10 x Full Irish', quantity: null, unit: null, lineTotalPrinted: null },
      ]),
    );
    expect(notAnInvoiceReason(r)).toContain('doesn’t look like an invoice or receipt');
  });

  it('refuses what the model said is something else, in its words', () => {
    const r = read(reply({ documentKind: 'other', documentLooksLike: 'a handwritten job sheet' }, []));
    expect(notAnInvoiceReason(r)).toContain('a handwritten job sheet');
  });

  it('lets a receipt with even one figure through', () => {
    expect(
      notAnInvoiceReason({
        ...base,
        lines: [
          { description: 'Milk', quantity: null, unit: null, lineTotalCents: null },
          { description: 'Eggs', quantity: 1, unit: null, lineTotalCents: 329 },
        ],
      }),
    ).toBeNull();
  });

  it('a PDF is refused only when EVERY page is something else', () => {
    const receipt = { ...base, lines: [{ description: 'Eggs', quantity: 1, unit: null, lineTotalCents: 329 }] };
    const terms = { ...base, notAnInvoice: 'terms and conditions' };
    expect(notAnInvoiceReason(mergeInvoicePages([receipt, terms]))).toBeNull();
    expect(notAnInvoiceReason(mergeInvoicePages([terms, terms]))).toContain('terms and conditions');
  });
});
