/**
 * "Add them as ingredients" on a scanned recipe card. Built from the shepherd's
 * pie card exactly as the live scanner read it (16 Dec, self-test round 1).
 */
import { describe, expect, it } from 'vitest';
import { rowProblem, rowToIngredient, rowsFromCard } from '../../src/scan/bulkIngredients';
import { reviewRecipeCard, type RecipeCardRead } from '../../src/scan/recipeCard';
import type { Ingredient, IngredientId, KitchenId } from '../../src/engine/types';

const CARD = {
  name: "SHEPHERD'S PIE",
  course: 'Main',
  yieldType: 'batch',
  portionsPerBatch: 8,
  batchUnit: null,
  components: [
    { name: 'lamb mince', qty: 1, unit: 'kg' },
    { name: 'onions, diced', qty: 2, unit: 'each' },
    { name: 'carrots, diced', qty: 3, unit: 'each' },
    { name: 'tomato puree', qty: 2, unit: 'tbsp' },
    { name: 'lamb stock', qty: 500, unit: 'ml' },
    { name: 'potatoes', qty: 1.5, unit: 'kg' },
    { name: 'butter', qty: 100, unit: 'g' },
    { name: 'milk', qty: 100, unit: 'ml' },
    { name: 'Salt & pepper to taste', qty: null, unit: null },
  ],
  method: null,
  uncertain: [],
} as unknown as RecipeCardRead;

const newLines = (ingredients: readonly Ingredient[]) =>
  reviewRecipeCard(CARD, { ingredients })
    .components.filter((c) => c.ingredient.kind === 'new')
    .map((c) => ({ read: c.read, unit: c.unit as string }));

describe('a recipe card offers its new lines as ingredients', () => {
  const rows = rowsFromCard(newLines([]));

  it('one row per new line, named without the preparation', () => {
    expect(rows.map((r) => r.name)).toEqual([
      'Lamb mince', 'Onions', 'Carrots', 'Tomato puree', 'Lamb stock', 'Potatoes', 'Butter', 'Milk',
    ]);
  });

  it('counts each one the way the card measures it — and asks for a spoon', () => {
    expect(Object.fromEntries(rows.map((r) => [r.name, r.stockUnit]))).toEqual({
      'Lamb mince': 'kg', Onions: 'each', Carrots: 'each', 'Tomato puree': '',
      'Lamb stock': 'L', Potatoes: 'kg', Butter: 'kg', Milk: 'L',
    });
    const puree = rows.find((r) => r.name === 'Tomato puree')!;
    expect(rowProblem(puree, [], [])).not.toBeNull();
  });

  it('never invents a pack or a price', () => {
    const made = rowToIngredient(rows[0]!, 'k' as KitchenId, null);
    expect(made.pack).toBeNull();
    expect(made.pricePerPack).toBeNull();
    expect(made.allergens).toEqual([]);
  });

  it('once added, the card is checked again and nothing is left off', () => {
    const ready = rows.map((r) => (r.stockUnit === '' ? { ...r, stockUnit: 'kg' } : r));
    const created: Ingredient[] = ready.map((r, i) => ({
      ...rowToIngredient(r, 'k' as KitchenId, null),
      id: `ing-${i}` as IngredientId,
    }));
    const again = reviewRecipeCard(CARD, { ingredients: created });
    expect(again.components.map((c) => c.ingredient.kind)).toEqual(Array(8).fill('matched'));
    expect(again.components).toHaveLength(8);
  });

  it('a card with nothing new offers nothing', () => {
    expect(rowsFromCard([])).toEqual([]);
  });
});
