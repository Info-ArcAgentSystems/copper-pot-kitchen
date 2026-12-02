import { describe, expect, it } from 'vitest';
import { isStaleChunk } from '../../src/ui/RouteBoundary';

describe('isStaleChunk', () => {
  it('recognises the browsers’ words for a file replaced by a newer deploy', () => {
    expect(
      isStaleChunk('Failed to fetch dynamically imported module: https://x/assets/Money-abc.js'),
    ).toBe(true); // Chrome
    expect(isStaleChunk('Importing a module script failed.')).toBe(true); // Safari
    expect(isStaleChunk('error loading dynamically imported module')).toBe(true); // Firefox
  });
  it('does not mistake a real bug for an update', () => {
    expect(isStaleChunk("Cannot read properties of undefined (reading 'map')")).toBe(false);
  });
});
