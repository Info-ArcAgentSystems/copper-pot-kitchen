/**
 * WHAT A RECIPE'S TAG SAYS, read from the recipe itself.
 *
 * The old "Missing — quantities unknown" was a label typed by hand that nothing
 * checked: a recipe could say "quantities missing" while its eggs were already
 * on the shopping list. Now the part the data can answer comes from the data —
 *
 *   incomplete  no ingredients at all, or lines with no quantity
 *               ("1 onion", "a splash of oil") — the engine already flags
 *               these as gaps on shopping and cost
 *   unchecked   complete, but nobody has said the quantities are right
 *   checked     he has said they are right (`locked`)
 *
 * — and only the part the data cannot know, "I have checked this", is his to
 * set. A stored `missing` reads as unchecked; no row needs migrating.
 *
 * Pure. It labels; it never changes what the engine does with the recipe.
 */

import type { Recipe } from '../engine/types';

export type RecipeStatus = 'incomplete' | 'unchecked' | 'checked';

export function recipeStatus(
  recipe: Pick<Recipe, 'confidence' | 'components' | 'unquantified'>,
): RecipeStatus {
  if (recipe.components.length === 0 || recipe.unquantified.length > 0) return 'incomplete';
  return recipe.confidence === 'locked' ? 'checked' : 'unchecked';
}

export const STATUS_TAG: Readonly<Record<RecipeStatus, string | null>> = {
  incomplete: 'Quantities missing',
  unchecked: 'Not checked yet',
  checked: null,
};
