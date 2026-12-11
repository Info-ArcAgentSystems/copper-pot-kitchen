/**
 * "Add all new lines" — the rows, what is filled in, and what stops a row.
 *
 * THE CASE THIS EXISTS FOR. A real receipt had ten lines that were not in his
 * ingredients yet, each behind its own form. The checklist fills only what the
 * receipt says, and never how he counts a thing.
 */

import { describe, expect, it } from 'vitest';
import {
  countFromPrintedPack,
  countedFromSaid,
  countPrintedPacks,
  packIsPrinted,
  rowProblem,
  rowToIngredient,
  startRows,
  type BulkRow,
} from '../../src/scan/bulkIngredients';
import type { Ingredient, IngredientId, KitchenId, StockUnit, SupplierId } from '../../src/engine/types';

const have = (name: string, stockUnit = 'kg'): Ingredient => ({
  id: name as IngredientId,
  kitchenId: 'k1' as KitchenId,
  name,
  category: null,
  stockUnit: stockUnit as StockUnit,
  recipeUnit: null,
  recipeUnitsPerStockUnit: null,
  pack: null,
  supplierId: null,
  pricePerPack: null,
  previousPrice: null,
  supplierCode: null,
  priceChecked: null,
  allergens: [],
});

const [rice, sausages] = startRows(['BASMATI RICE 1KG', 'SAUSAGES B&P']) as [BulkRow, BulkRow];

describe('startRows — only what the receipt says', () => {
  it('names each row from its line and fills the printed pack', () => {
    expect(rice).toMatchObject({ name: 'Basmati Rice 1KG', packSize: '1', packUnit: 'kg', include: true });
  });

  it('a line with no size is counted per item: a pack of 1 each, as the receipt charges', () => {
    expect(sausages).toMatchObject({ stockUnit: 'each', packSize: '1', packUnit: 'each', countedFrom: 'item' });
  });

  it('counts from what the line measures, and says so', () => {
    expect(rice).toMatchObject({ stockUnit: 'kg', countedFrom: 'weight' });
    expect(countedFromSaid(rice)).toBe('the receipt prints 1 kg');
    expect(countedFromSaid(sausages)).toBe('the receipt charges per item');
  });
});

describe('startRows — the real Aldi receipt, 11 Dec: nothing left blank', () => {
  const rows = startRows([
    { description: 'POTATO WEDGES 750G', articleCode: '272038' },
    { description: 'JUICE ORANGE FC 2L' },
    { description: 'BUNS SEEDED 6PK' },
    { description: 'SAUSAGES JUMBO' },
    { description: 'CLOTHS ALL PURPOSE', food: false },
  ]);

  it('every row is ready to add without a single tap', () => {
    const ticked = rows.filter((r) => r.include);
    expect(ticked.map((r) => rowProblem(r, [], ticked.filter((o) => o !== r)))).toEqual([null, null, null, null]);
  });

  it('weight → kg, volume → L, a printed count → a pack of that many, nothing → per item', () => {
    expect(rows.map((r) => [r.stockUnit, r.packSize, r.packUnit])).toEqual([
      ['kg', '750', 'g'],
      ['L', '2', 'l'],
      ['each', '6', 'each'],
      ['each', '1', 'each'],
      ['each', '1', 'each'],
    ]);
  });

  it('what the scanner says is not food starts unticked, and says why', () => {
    expect(rows[4]).toMatchObject({ include: false, notFood: true });
  });

  it('the shop’s product code goes onto the ingredient — with its supplier only', () => {
    const [wedges] = rows as [BulkRow];
    expect(rowToIngredient(wedges, 'k1' as KitchenId, 'aldi' as SupplierId).supplierCode).toBe('272038');
    expect(rowToIngredient(wedges, 'k1' as KitchenId, null).supplierCode).toBeNull();
  });

  it('a pack of one item, or of the printed count, is the receipt’s own — not assumed', () => {
    expect(rowToIngredient(rows[2] as BulkRow, 'k1' as KitchenId, null).pack).toEqual({ size: 6, unit: 'each', assumed: false });
    expect(rowToIngredient(rows[3] as BulkRow, 'k1' as KitchenId, null).pack).toEqual({ size: 1, unit: 'each', assumed: false });
  });
});

describe('rowProblem — what stops a row', () => {
  it('needs a stock unit — a row he has cleared is not added', () => {
    expect(rowProblem({ ...rice, stockUnit: '' }, [], [])).toMatch(/how you count it/);
    expect(rowProblem(rice, [], [])).toBeNull();
  });

  it('a printed 1 kg pack against a stock unit it cannot convert to is refused', () => {
    expect(rowProblem({ ...rice, stockUnit: 'L' }, [], [])).toMatch(/can’t be priced against L/);
  });

  it('clearing the pack lets the row through — it is added unpriced, not mispriced', () => {
    expect(rowProblem({ ...rice, stockUnit: 'L', packSize: '', packUnit: '' }, [], [])).toBeNull();
  });

  it('half a pack is a problem, not a guess', () => {
    expect(rowProblem({ ...sausages, stockUnit: 'each', packSize: '6', packUnit: '' }, [], [])).toMatch(/both/);
  });

  it('refuses a name he already has, and two rows with one name', () => {
    expect(rowProblem({ ...rice, stockUnit: 'kg' }, [have('basmati rice 1kg')], [])).toMatch(/already one of your/);
    const twin = { ...sausages, name: 'Basmati Rice 1KG' };
    expect(rowProblem({ ...rice, stockUnit: 'kg' }, [], [twin])).toMatch(/same name/);
    expect(rowProblem({ ...rice, stockUnit: 'kg' }, [], [{ ...twin, include: false }])).toBeNull();
  });

  it('needs a name', () => {
    expect(rowProblem({ ...rice, name: '  ' }, [], [])).toMatch(/name/);
  });
});

describe('rowToIngredient — what gets written', () => {
  it('a printed pack is confirmed, with no price and no allergens', () => {
    const made = rowToIngredient({ ...rice, stockUnit: 'kg' }, 'k1' as KitchenId, 'sup' as SupplierId);
    expect(made).toMatchObject({
      name: 'Basmati Rice 1KG',
      stockUnit: 'kg',
      pack: { size: 1, unit: 'kg', assumed: false },
      supplierId: 'sup',
      pricePerPack: null,
      allergens: [],
    });
  });

  it('a pack he typed himself is his figure, but still assumed', () => {
    const made = rowToIngredient({ ...rice, stockUnit: 'kg', packSize: '2' }, 'k1' as KitchenId, null);
    expect(made.pack).toEqual({ size: 2, unit: 'kg', assumed: true });
    expect(packIsPrinted({ ...rice, packSize: '2' })).toBe(false);
    expect(packIsPrinted(rice)).toBe(true);
  });

  it('no pack, no pack — when he clears it', () => {
    expect(rowToIngredient({ ...sausages, packSize: '', packUnit: '' }, 'k1' as KitchenId, null).pack).toBeNull();
  });
});

describe('one-tap counts', () => {
  const rows = startRows(['POTATO WEDGES 750G', 'JUICE ORANGE FC 2L', 'DINNER ROLL 8 PK', 'GARLIC']);

  it('counts printed weight packs by the kg and volume packs by the litre — only those', () => {
    expect(rows.map(countFromPrintedPack)).toEqual(['kg', 'L', null, null]);
  });

  it('one tap fills only empty, ticked rows with a printed weight or volume', () => {
    const blank = rows.map((r) => ({ ...r, stockUnit: '' }));
    const mine = blank.map((r, i) => (i === 1 ? { ...r, stockUnit: 'each' } : r));
    const off = mine.map((r, i) => (i === 0 ? { ...r, include: false } : r));
    expect(countPrintedPacks(off).map((r) => r.stockUnit)).toEqual(['', 'each', '', '']);
    expect(countPrintedPacks(blank).map((r) => r.stockUnit)).toEqual(['kg', 'L', '', '']);
  });

  it('what it fills prices: a 750 g pack counted by the kg has no problem', () => {
    const [wedges] = countPrintedPacks(rows);
    expect(wedges !== undefined && rowProblem(wedges, [], [])).toBeNull();
    const juice = countPrintedPacks(rows)[1];
    expect(juice !== undefined && rowProblem(juice, [], [])).toBeNull();
  });
});
