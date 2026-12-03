/**
 * Sous answers, as sentences.
 *
 * PURE, so it runs in Node with no DOM. The screen used to render
 * `JSON.stringify(result)`; this is what replaced it.
 *
 * Two things are pinned throughout: the wording a person actually reads, and that
 * every figure in it came from the engine already formatted. A renderer that
 * reached past the formatter and rounded something itself would be a second
 * answer, free to disagree with the screen showing the same data.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { renderAnswer } from '../../src/ui/sousAnswer';
import type { HowMuch, SousData, ToolResult } from '../../src/sous/tools';
import type {
  Cents,
  IngredientId,
  PurchaseUnit,
  StockUnit,
} from '../../src/engine/types';

const kg = 'kg' as StockUnit;

const data: SousData = {
  jobs: [],
  recipes: [],
  ingredients: [],
  customers: [],
  rates: [],
  stock: [],
  templates: [],
  today: '2026-08-20',
  horizon: '2026-08-27',
};

const line = (over: Record<string, unknown> = {}) => ({
  ingredientId: 'adobo' as IngredientId,
  name: 'adobo',
  required: { value: 3.15, unit: kg },
  onHand: { value: 0, unit: kg },
  purchased: { value: 0, unit: kg },
  outstanding: { value: 3.15, unit: kg },
  surplus: null,
  packs: { packs: 4, overage: { value: 0.85, unit: kg } },
  unreconciled: 0,
  ...over,
});

const howMuch = (v: HowMuch): ToolResult => ({ kind: 'how_much', value: v });

const needed = (over: Record<string, unknown> = {}): HowMuch =>
  ({
    state: 'needed',
    name: 'adobo',
    from: '2026-08-20',
    to: '2026-08-27',
    line: line(),
    pack: { size: 1, unit: 'kg' as PurchaseUnit, assumed: false },
    ...over,
  }) as HowMuch;

describe('"how much X do I need" — the question that started this', () => {
  it('answers with a quantity and the packs to buy', () => {
    // The whole point. This used to return {from, to, anomalies}.
    const answer = renderAnswer(howMuch(needed()), data);

    expect(answer.lead).toContain('3.15 kg');
    expect(answer.lead).toContain('adobo');
    expect(answer.lead).toContain('4 × 1 kg');
  });

  it('STATES THE WINDOW it answered for, even when it names packs', () => {
    // When he asked no dates, the window is a default he never chose. A figure
    // that does not say what it covers is a figure he cannot check — a week's
    // adobo and a month's adobo read identically otherwise.
    const answer = renderAnswer(howMuch(needed()), data);

    // Readable dates (Nov 2026), not ISO strings.
    expect(answer.lead).toContain('between Thu 20 Aug and Thu 27 Aug');
    expect(answer.lead).toContain('4 × 1 kg');
    expect(answer.lead).not.toMatch(/which dates|specify/i);
  });

  it('SAYS SO when nothing in the window needs it', () => {
    // Rule 8, and the exact failure reported: a zero requirement is a real answer
    // and must be stated, not swapped for an unrelated object.
    const answer = renderAnswer(
      howMuch({ state: 'none_needed', name: 'adobo', from: '2026-08-20', to: '2026-08-27' }),
      data,
    );

    expect(answer.lead).toContain('No adobo needed');
    expect(answer.lead).toContain('Thu 20 Aug');
    expect(answer.lead).not.toContain('anomal');
  });

  /**
   * BLOCKED MUST NOT READ LIKE ZERO.
   *
   * The two states differ by one field in the tool result and by everything on
   * screen. "No beef mince needed" ends the matter; "I cannot work this out, and
   * here is the reason" sends him to fix it. Rendering them alike would put the
   * defect back at the last layer.
   */
  const blocked = (over: Record<string, unknown> = {}): HowMuch =>
    ({
      state: 'blocked',
      name: 'beef mince',
      from: '2026-08-20',
      to: '2026-08-27',
      usedBy: ['BEEF LASAGNE'],
      blockers: [
        {
          reason: 'no_portions',
          recipeId: 'lasagne' as never,
          ingredientId: null,
          detail: 'BEEF LASAGNE: portions not allocated',
        },
      ],
      ...over,
    }) as HowMuch;

  it('NEVER says "no beef mince needed" when the quantity is merely blocked', () => {
    const answer = renderAnswer(howMuch(blocked()), data);

    expect(answer.lead).not.toMatch(/^No beef mince needed/);
    expect(answer.lead.toLowerCase()).not.toContain('nothing');
  });

  it('says it cannot work the figure out, and names the window', () => {
    const answer = renderAnswer(howMuch(blocked()), data);

    expect(answer.lead).toContain('beef mince');
    // Readable dates (Nov 2026), not ISO strings.
    expect(answer.lead).toContain('between Thu 20 Aug and Thu 27 Aug');
    expect(answer.lead).toMatch(/can't|cannot/i);
  });

  it('names the dish that uses it, so he knows where to look', () => {
    const answer = renderAnswer(howMuch(blocked()), data);

    expect(answer.detail.join(' ')).toContain('BEEF LASAGNE');
  });

  it('flags what needs fixing, and where — not just that something is wrong', () => {
    // Routed through the SAME map the Shopping screen uses, so Ask Sous and the
    // screen cannot send him to two different places for one gap.
    const answer = renderAnswer(howMuch(blocked()), data);

    expect(answer.flags.join(' ')).toContain('portions not allocated');
    expect(answer.flags.join(' ')).toContain('Jobs');
  });

  it('still answers when the blockers list is empty', () => {
    // A gap the filter could not attribute leaves nothing to show. The lead is
    // still the honest answer, and it must not render as a zero.
    const answer = renderAnswer(howMuch(blocked({ blockers: [] })), data);

    expect(answer.lead).toMatch(/can't|cannot/i);
    expect(answer.lead).not.toContain('No beef mince needed');
  });

  it('distinguishes "no such ingredient" from "none needed"', () => {
    // Different problems with different fixes. Blurring them sends him looking in
    // the wrong place.
    const answer = renderAnswer(
      howMuch({ state: 'no_such_ingredient', asked: 'adobo', near: [] }),
      data,
    );

    expect(answer.lead).toContain('no ingredient called');
    expect(answer.detail.join(' ')).toContain('Ingredients');
  });

  it('does not claim the kitchen has nothing when something similar is stored', () => {
    // The reported sentence was printed about an ingredient on the Ingredients
    // screen. A flat denial there is false, not merely unhelpful.
    const answer = renderAnswer(
      howMuch({ state: 'no_such_ingredient', asked: 'soy sauce', near: ['Light soy'] }),
      data,
    );

    expect(answer.lead).not.toContain('You have no ingredient');
    expect(answer.lead).toContain('Nothing is stored under exactly');
    expect(answer.detail).toEqual(['Light soy']);
  });

  it('NAMES the candidates when several match, and picks none', () => {
    // A guess about which ingredient he meant is a wrong shopping quantity.
    const answer = renderAnswer(
      howMuch({ state: 'ambiguous', asked: 'chicken', matches: ['chicken breast', 'chicken thigh'] }),
      data,
    );

    expect(answer.detail).toEqual(['chicken breast', 'chicken thigh']);
    expect(answer.lead).toContain('More than one');
  });

  it('says he has enough rather than "buy 0"', () => {
    const answer = renderAnswer(
      howMuch(needed({ line: line({ outstanding: { value: 0, unit: kg }, onHand: { value: 4, unit: kg } }) })),
      data,
    );

    expect(answer.lead).toContain('enough');
    expect(answer.lead).not.toMatch(/\b0 kg\b/);
  });

  it('states the quantity when there is no pack size, rather than dropping it', () => {
    const answer = renderAnswer(howMuch(needed({ line: line({ packs: null }), pack: null })), data);

    expect(answer.lead).toContain('3.15 kg');
    expect(answer.flags.join(' ')).toContain('No pack size');
  });

  it('warns that an unreconciled figure may be TOO HIGH, not too low', () => {
    // Direction matters: unconverted stock was left out of the subtraction, so the
    // figure over-states. The wrong direction sends him buying more.
    const answer = renderAnswer(howMuch(needed({ line: line({ unreconciled: 1 }) })), data);

    expect(answer.flags.join(' ')).toContain('more than you actually need');
  });

  it('surfaces an assumed pack size, since it makes the pack count wrong', () => {
    const answer = renderAnswer(
      howMuch(needed({ pack: { size: 1, unit: 'kg' as PurchaseUnit, assumed: true } })),
      data,
    );

    expect(answer.flags.join(' ')).toContain('assumed');
  });
});

describe('money reads as a sentence, with nulls intact', () => {
  const money = (over: Record<string, unknown> = {}): ToolResult =>
    ({
      kind: 'money',
      value: {
        from: '2026-08-01',
        to: '2026-08-31',
        total: {
          jobs: 2,
          revenue: { total: 90000 as Cents, priced: 2, unpriced: 0 },
          foodCost: { total: 2700 as Cents, costed: 2, uncosted: 0 },
          margin: { total: 87300 as Cents, withMargin: 2, withoutMargin: 0 },
          cancelled: { jobs: 0, revenue: { total: null, priced: 0, unpriced: 0 } },
          missing: [],
          ...over,
        },
      },
    }) as ToolResult;

  // Dec 2026: the figures moved from the lead sentence into a label → value
  // table (the lead says how many jobs and when). Same invariants, new home.
  const fig = (a: ReturnType<typeof renderAnswer>, label: string): string | undefined =>
    a.figures?.find((f) => f.label === label)?.value;

  it('shows the figures, and says which dates and how many jobs', () => {
    const answer = renderAnswer(money(), data);

    expect(answer.lead).toBe('2 jobs between Sat 1 Aug and Mon 31 Aug.');
    expect(fig(answer, 'Revenue')).toBe('€900.00');
    expect(fig(answer, 'Food cost')).toBe('€27.00');
  });

  it('RULE 8: an unknown reads as words, never €0.00', () => {
    const answer = renderAnswer(
      money({ revenue: { total: null, priced: 0, unpriced: 2 }, margin: { total: null, withMargin: 0, withoutMargin: 2 } }),
      data,
    );

    expect(fig(answer, 'Revenue')).toBe('not known yet');
    expect(fig(answer, 'Margin')).toBe('not known yet');
    expect(JSON.stringify(answer)).not.toContain('€0.00');
  });

  it('names what is missing and where to fix it', () => {
    const answer = renderAnswer(
      money({
        revenue: { total: null, priced: 0, unpriced: 1 },
        missing: [{ reason: 'unpriced_ingredient', detail: 'Egg has no price per pack' }],
      }),
      data,
    );
    expect(answer.flags).toContain('Egg has no price per pack — fix in Library → Ingredients');
  });

  it('no jobs in the dates is said plainly, not as unknown money', () => {
    const answer = renderAnswer(money({ jobs: 0, revenue: { total: null, priced: 0, unpriced: 0 } }), data);
    expect(answer.lead).toMatch(/^No jobs between .* so there is nothing to report\.$/);
    expect(answer.lead).not.toContain('not known');
  });

  it('RULE 11: says what a subtotal does not cover', () => {
    const answer = renderAnswer(
      money({ revenue: { total: 30000 as Cents, priced: 1, unpriced: 1 } }),
      data,
    );

    expect(answer.flags.join(' ')).toContain('could not be priced');
  });
});

describe('clarify returns a question, never a fact', () => {
  it('renders the question as the answer', () => {
    const answer = renderAnswer(
      { kind: 'clarify', value: { question: 'Which Saturday did you mean?' } },
      data,
    );

    expect(answer.lead).toBe('Which Saturday did you mean?');
    expect(answer.detail).toEqual([]);
  });
});

describe('a proposal says nothing is saved yet', () => {
  it('states the confirmation requirement in the answer itself', () => {
    const answer = renderAnswer(
      { kind: 'proposal', value: { jobId: 'j1', changes: {}, impact: {}, after: {} } } as never,
      data,
    );

    expect(answer.lead.toLowerCase()).toContain('confirm');
  });
});

describe('the renderer computes nothing', () => {
  const code = readFileSync(
    fileURLToPath(new URL('../../src/ui/sousAnswer.ts', import.meta.url)),
    'utf8',
  )
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '');

  it.each(['Math.round', 'Math.ceil', 'Math.floor', 'Math.max', 'toFixed'])(
    'contains no %s',
    (token) => {
      expect(code).not.toContain(token);
    },
  );

  it('does no subtraction or division of its own', () => {
    // Every figure arrives computed. A total re-derived here would be a second
    // answer, free to disagree with the screen showing the same data.
    expect(code).not.toMatch(/\.value\s*[-/*]\s*/);
    expect(code).not.toMatch(/reduce\(/);
  });
});
