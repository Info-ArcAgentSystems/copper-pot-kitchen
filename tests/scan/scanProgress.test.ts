/**
 * The reading bar only ever shows what the screen knows: a stage, or how many
 * pieces of the receipt have come back. Never a percentage of its own making.
 */
import { describe, expect, it } from 'vitest';
import { barFraction } from '../../src/features/scan/ScanProgress';

describe('the reading bar', () => {
  it('moves only when a piece comes back', () => {
    expect(barFraction({ stage: 'reading', done: 0, of: 4 })).toBeCloseTo(0.1);
    expect(barFraction({ stage: 'reading', done: 2, of: 4 })).toBeCloseTo(0.5);
    expect(barFraction({ stage: 'reading', done: 4, of: 4 })).toBeCloseTo(0.9);
  });

  it('never passes the end, even if a count runs over', () => {
    expect(barFraction({ stage: 'reading', done: 9, of: 4 })).toBeCloseTo(0.9);
  });

  it('sits at a stage when there is nothing to count', () => {
    expect(barFraction({ stage: 'preparing', done: 0, of: 0 })).toBeCloseTo(0.05);
    expect(barFraction({ stage: 'reading', done: 0, of: 0 })).toBeCloseTo(0.1);
    expect(barFraction({ stage: 'checking', done: 3, of: 3 })).toBeCloseTo(0.95);
  });
});
