/**
 * ONE PHOTO, ONE TAP — the real Aldi receipt of 20 Nov 2026, read cleanly on
 * 11 Dec, saved from an empty kitchen with a single tap.
 */
import { describe, expect, it } from 'vitest';
import type { Db, Row } from '../../src/data/db';
import { planOneTap } from '../../src/scan/invoiceOneTap';
import { saveInOneTap } from '../../src/scan/commit';
import { reviewInvoice, type InvoiceRead } from '../../src/scan/invoice';
import type { KitchenId } from '../../src/engine/types';

const K = 'k1' as KitchenId;
type L = [code: string, description: string, euro: number, food?: false];
const times = (n: number, l: L): L[] => Array.from({ length: n }, () => l);

/** The receipt as printed: code, description, price — top to bottom. */
const ALDI: L[] = [
  ...times(4, ['401634', 'JUICE ORANGE FC 2L', 2.79]),
  ...times(2, ['383276', 'NAAN BREAD G&C', 0.79]),
  ...times(3, ['340814', 'SS BABY POTATO', 1.49]),
  ['781322', 'ROOSTER 5KG', 7.49],
  ...times(2, ['382153', 'HAM FILLET LARGE', 9.99]),
  ...times(2, ['275532', 'CHERRY TOMATOES', 0.99]),
  ...times(6, ['404502', 'SAUSAGES JUMBO', 1.49]),
  ...times(3, ['388035', 'MINCE BEEF 18% FAT', 5.89]),
  ...times(6, ['590059', 'BABY CARROTS', 0.99]),
  ...times(2, ['262344', 'BASMATI RICE 1KG', 1.59]),
  ...times(2, ['405605', 'BLACK PUDDING 300G', 0.99]),
  ...times(2, ['399012', 'PUDDING WHITE', 0.99]),
  ['619073', 'SPONGE SCOURERS', 0.75, false],
  ...times(2, ['383276', 'NAAN BREAD G&C', 0.79]),
  ['633099', 'ANTI-BAC WUL 500ML', 0.89, false],
  ...times(7, ['272038', 'POTATO WEDGES 750G', 0.89]),
  ...times(3, ['383142', 'BUNS SEEDED 6PK', 0.99]),
  ['382191', 'BREAD WHITE SLICED', 0.85],
  ...times(4, ['778009', 'CURRYSAUCE TUB250G', 2.19]),
  ['488911', 'RSS KETCHUP', 0.99],
  ['343917', 'CLOTHS ALL PURPOSE', 0.75, false],
  ...times(3, ['340782', 'MUSHROOM 433G', 1.49]),
  ...times(3, ['463818', 'BOLOGNESE SAUCE', 0.89]),
  ['367456', 'PASTRIES FROZEN', 3.69],
  ['273810', 'GARLIC', 0.49],
  ['276929', 'BLUEBERRIES 500G', 5.99],
  ['340837', 'STRAWBERRY 400G', 4.49],
  ['574281', 'RASPBERRIES 125G', 2.49],
];

const read: InvoiceRead = {
  supplier: 'Aldi Stores (Ireland) Ltd',
  invoiceDate: '2026-11-20',
  foreignCurrency: null,
  printedTotalsCents: [13489, 13489], // this fixture's lines, summed
  lines: ALDI.map(([articleCode, description, euro, food]) => ({
    description,
    quantity: 1,
    unit: null,
    lineTotalCents: Math.round(euro * 100),
    articleCode,
    food: food ?? null,
  })),
  uncertain: [],
};

/** A database in memory, enough for the repositories this save uses. */
function memoryDb(): Db & { tables: Record<string, Row[]> } {
  const tables: Record<string, Row[]> = { suppliers: [], ingredients: [] };
  let n = 0;
  return {
    tables,
    async selectAll(t: string) { return [...(tables[t] ?? [])]; },
    async insert(t: string, rows: readonly Row[]) {
      const made = rows.map((r: Row) => ({ ...r, id: `${t}-${(n += 1)}` }));
      tables[t] = [...(tables[t] ?? []), ...made];
      return made;
    },
    async update(t: string, id: string, patch: Row) {
      tables[t] = (tables[t] ?? []).map((r) => (r['id'] === id ? { ...r, ...patch } : r));
      return (tables[t] ?? []).filter((r) => r['id'] === id);
    },
  } as unknown as Db & { tables: Record<string, Row[]> };
}

describe('planOneTap — what the one tap will do, from an empty kitchen', () => {
  const plan = planOneTap(read, { ingredients: [], suppliers: [] }, K);

  it('adds the supplier and every food line — 24 ingredients, nothing to type', () => {
    expect(plan.supplierToAdd).toBe('Aldi Stores (Ireland) Ltd');
    expect(plan.toCreate).toHaveLength(24);
    expect(plan.blocked).toEqual([]);
  });

  it('leaves the three non-food lines out, unticked', () => {
    expect(plan.rows.filter((r) => !r.include).map((r) => r.description)).toEqual([
      'SPONGE SCOURERS', 'ANTI-BAC WUL 500ML', 'CLOTHS ALL PURPOSE',
    ]);
  });

  it('prices all 24 in the same tap — no "is each one a pack?" asked of any line', () => {
    expect(plan.pricesToSave).toBe(24);
    expect(plan.stillNeedsYou).toEqual([]);
  });

  it('one tick includes a non-food line', () => {
    const more = planOneTap(read, { ingredients: [], suppliers: [] }, K, new Set(['CLOTHS ALL PURPOSE']));
    expect(more.toCreate).toHaveLength(25);
  });
});

describe('saveInOneTap — the tap itself', () => {
  it('writes supplier, 24 ingredients with their codes, and 24 prices', async () => {
    const db = memoryDb();
    const plan = planOneTap(read, { ingredients: [], suppliers: [] }, K);
    const result = await saveInOneTap(db, K, read, plan, '2026-12-11');

    expect(result).toMatchObject({ ok: true, supplierAdded: 'Aldi Stores (Ireland) Ltd', ingredientsAdded: 24, pricesSaved: 24 });
    const wedges = db.tables['ingredients']?.find((r) => r['name'] === 'Potato Wedges 750G');
    expect(wedges).toMatchObject({ supplier_code: '272038', stock_unit: 'kg', pack_size: 750, pack_unit: 'g', price_per_pack: 0.89 });
    const sausages = db.tables['ingredients']?.find((r) => r['name'] === 'Sausages Jumbo');
    expect(sausages).toMatchObject({ stock_unit: 'each', pack_size: 1, pack_unit: 'each', price_per_pack: 1.49 });
  });

  it('the NEXT receipt from Aldi matches on the codes — even with names printed differently', async () => {
    const db = memoryDb();
    await saveInOneTap(db, K, read, planOneTap(read, { ingredients: [], suppliers: [] }, K), '2026-12-11');
    const { ingredientToDomain, supplierToDomain } = await import('../../src/data/mappers');
    const owner = {
      ingredients: (db.tables['ingredients'] ?? []).map((r) => ingredientToDomain(r as never)),
      suppliers: (db.tables['suppliers'] ?? []).map((r) => supplierToDomain(r as never)),
    };
    const next: InvoiceRead = {
      ...read,
      lines: [{ description: 'POTATO WEDGES', quantity: 1, unit: null, lineTotalCents: 99, articleCode: '272038', food: null }],
      printedTotalsCents: [99],
    };
    const line = reviewInvoice(next, owner).lines[0];
    expect(line?.matchedBy).toBe('code');
    expect(line?.price).toMatchObject({ kind: 'priced', pricePerPack: 99 });
  });

  it('a second tap after a partial failure adds nothing twice', async () => {
    const db = memoryDb();
    const plan = planOneTap(read, { ingredients: [], suppliers: [] }, K);
    await saveInOneTap(db, K, read, plan, '2026-12-11');
    const again = await saveInOneTap(db, K, read, plan, '2026-12-11');
    expect(again.ingredientsAdded).toBe(0);
    expect(db.tables['ingredients']).toHaveLength(24);
    expect(db.tables['suppliers']).toHaveLength(1);
  });
});

describe('one item is one pack — only on evidence', async () => {
  const { oneItemIsOnePack, packCountFromLine } = await import('../../src/scan/packFromLine');

  it('reads a printed count, and refuses a multipack', () => {
    expect(packCountFromLine('BUNS SEEDED 6PK')).toBe(6);
    expect(packCountFromLine('DINNER ROLL 8 PK')).toBe(8);
    expect(packCountFromLine('COKE 6X330ML')).toBeNull();
    expect(packCountFromLine('GARLIC')).toBeNull();
  });

  it('the printed size, the printed count, or one-per-item counting — nothing else', () => {
    expect(oneItemIsOnePack('POTATO WEDGES 750G', { size: 750, unit: 'g' })).toBe(true);
    expect(oneItemIsOnePack('POTATO WEDGES 750G', { size: 1, unit: 'kg' })).toBe(false);
    expect(oneItemIsOnePack('BUNS SEEDED 6PK', { size: 6, unit: 'each' })).toBe(true);
    expect(oneItemIsOnePack('BUNS SEEDED 6PK', { size: 1, unit: 'each' })).toBe(false);
    expect(oneItemIsOnePack('GARLIC', { size: 1, unit: 'each' })).toBe(true);
    expect(oneItemIsOnePack('GARLIC', { size: 1, unit: 'kg' })).toBe(false);
  });
});

describe('the scanner’s product code and food flag are read off the reply', async () => {
  const { validateInvoice } = await import('../../src/scan/parseImage');
  it('keeps the code — reported, or left at the front of the description — and the not-food flag', () => {
    const out = validateInvoice({
      read: {
        supplier: 'Aldi', invoiceDate: null, uncertain: [], totalsPrinted: [{ label: 'Total', amount: 2.53 }],
        lines: [
          { description: 'GARLIC', articleCode: '273810', isFood: true, quantity: 1, unit: null, lineTotalPrinted: 0.49 },
          { description: '343917 CLOTHS ALL PURPOSE', articleCode: null, isFood: false, quantity: 1, unit: null, lineTotalPrinted: 0.75 },
          { description: 'BREAD', articleCode: 'n/a', quantity: 1, unit: null, lineTotalPrinted: 1.29 },
        ],
      },
    });
    if (out.kind !== 'read') throw new Error('expected a read');
    expect(out.read.lines.map((l) => [l.description, l.articleCode, l.food])).toEqual([
      ['GARLIC', '273810', null],
      ['CLOTHS ALL PURPOSE', '343917', false],
      ['BREAD', null, null],
    ]);
  });
});
