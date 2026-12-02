import { describe, expect, it } from 'vitest';
import { recipeStatus, STATUS_TAG } from '../../src/ui/recipeStatus';
import type { Recipe } from '../../src/engine/types';

const line = { kind: 'ingredient' } as unknown as Recipe['components'][number];
const vague = { item: '1 onion' } as unknown as Recipe['unquantified'][number];
const r = (
  confidence: Recipe['confidence'],
  components: Recipe['components'] = [],
  unquantified: Recipe['unquantified'] = [],
) => ({ confidence, components, unquantified });

describe('recipeStatus', () => {
  it('says "quantities missing" only when the recipe really is missing them', () => {
    expect(recipeStatus(r('locked'))).toBe('incomplete'); // no ingredients, whatever the label
    expect(recipeStatus(r('confirm', [line], [vague]))).toBe('incomplete'); // an unquantified line
  });

  it('never says "missing" about a recipe whose quantities are all there', () => {
    // The live case: Full Irish, labelled "missing", with Eggs 2 each added.
    expect(recipeStatus(r('missing', [line]))).toBe('unchecked');
    expect(STATUS_TAG[recipeStatus(r('missing', [line]))]).toBe('Not checked yet');
  });

  it('is checked only when he has said so', () => {
    expect(recipeStatus(r('locked', [line]))).toBe('checked');
    expect(recipeStatus(r('confirm', [line]))).toBe('unchecked');
    expect(STATUS_TAG.checked).toBeNull();
  });
});
