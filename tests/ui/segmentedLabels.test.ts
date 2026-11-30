/**
 * REGRESSION (Nov 2026): Library's Recipes / Ingredients tabs were BLANK on every
 * phone. The stylesheet hid `.seg-long` below 420px for all tabs, but only tabs
 * that also carry a `.seg-short` have anything to show instead.
 *
 * The rule: `.seg-long` may only be hidden where a `.seg-short` sibling exists.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../../src/styles/app.css', import.meta.url), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  '',
);

describe('segmented tab labels', () => {
  it('never hides the only label a tab has', () => {
    const rules = [...css.matchAll(/([^{}]*\.seg-long[^{}]*)\{([^}]*)\}/g)];
    for (const [, selector = '', body = ''] of rules) {
      if (!/display:\s*none/.test(body)) continue;
      expect(selector, `"${selector.trim()}" hides .seg-long without checking for a short label`).toMatch(
        /:has\(\s*>?\s*\.seg-short\s*\)/,
      );
    }
  });
});
