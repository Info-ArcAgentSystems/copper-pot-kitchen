/**
 * Cropping a receipt photo to its print, straightening it, and cutting it
 * between lines. Shapes taken from a real Aldi photo: the receipt filled
 * columns 371–719 of a 1080-wide picture, beside a wall as bright as the paper.
 */
import { describe, expect, it } from 'vitest';
import { contrastLevels, cutRows, inkBox, skewAngle } from '../../src/scan/receiptLayout';

const flat = (n: number, v: number) => new Array<number>(n).fill(v);

describe('inkBox — crop to where the print is', () => {
  it('finds the receipt column beside a bare wall, with a margin', () => {
    const cols = flat(1080, 2);
    for (let x = 371; x < 719; x += 1) cols[x] = x % 40 < 30 ? 300 : 40; // text, with word gaps
    const box = inkBox(cols, () => flat(1920, 50), 1080, 1920);
    expect(box.x).toBeLessThanOrEqual(371);
    expect(box.x).toBeGreaterThan(300);
    expect(box.x + box.width).toBeGreaterThanOrEqual(719);
    expect(box.x + box.width).toBeLessThan(800);
  });

  it('keeps a price column that sits apart from the descriptions', () => {
    const cols = flat(1000, 0);
    for (let x = 300; x < 560; x += 1) cols[x] = 200; // descriptions
    for (let x = 620; x < 700; x += 1) cols[x] = 200; // prices, 60 px away
    const box = inkBox(cols, () => flat(1500, 50), 1000, 1500);
    expect(box.x + box.width).toBeGreaterThanOrEqual(700);
  });

  it('leaves a page that is print edge to edge whole', () => {
    expect(inkBox(flat(1000, 100), () => flat(1400, 100), 1000, 1400)).toEqual({
      x: 0, y: 0, width: 1000, height: 1400,
    });
  });

  it('leaves a photo with no print at all whole — nothing to crop to', () => {
    expect(inkBox(flat(800, 0), () => flat(600, 0), 800, 600)).toEqual({ x: 0, y: 0, width: 800, height: 600 });
  });
});

describe('cutRows — cut a long strip between lines', () => {
  // 40 px per printed line: 28 rows of ink then a 12-row gap.
  const strip = (height: number) =>
    Array.from({ length: height }, (_, y) => (y % 40 < 28 ? 300 : 0));

  it('every cut lands in a gap between lines, never through one', () => {
    const cuts = cutRows(strip(4000), 1300);
    expect(cuts.length).toBeGreaterThanOrEqual(2);
    for (const c of cuts) expect(c % 40).toBeGreaterThanOrEqual(28);
  });

  it('does not cut a strip that is short enough to send whole', () => {
    expect(cutRows(strip(1500), 1300)).toEqual([]);
  });

  it('pieces stay within a sensible size', () => {
    const cuts = [0, ...cutRows(strip(6000), 1300), 6000];
    for (let i = 1; i < cuts.length; i += 1) {
      expect((cuts[i] ?? 0) - (cuts[i - 1] ?? 0)).toBeLessThanOrEqual(1300 * 1.25 + 1);
    }
  });
});

describe('skewAngle — straighten before cutting', () => {
  const lines = (degrees: number) => {
    const xs: number[] = [];
    const ys: number[] = [];
    const t = Math.tan((degrees * Math.PI) / 180);
    for (let line = 0; line < 30; line += 1) {
      for (let x = 0; x < 600; x += 3) {
        xs.push(x);
        ys.push(100 + line * 40 + x * t);
      }
    }
    return { xs, ys };
  };

  it('finds a 3° tilt', () => {
    const { xs, ys } = lines(3);
    expect(skewAngle(xs, ys, 1400)).toBeCloseTo(3, 0);
  });

  it('finds a −2° tilt', () => {
    const { xs, ys } = lines(-2);
    expect(skewAngle(xs, ys, 1400)).toBeCloseTo(-2, 0);
  });

  it('leaves straight print alone, and never rotates on too little evidence', () => {
    const { xs, ys } = lines(0);
    expect(skewAngle(xs, ys, 1400)).toBe(0);
    expect(skewAngle([1, 2, 3], [4, 5, 6], 100)).toBe(0);
  });
});

describe('contrastLevels', () => {
  it('stretches faint print on grey paper', () => {
    const h = flat(256, 0);
    h[150] = 50; // faint print
    h[205] = 900; // greyish paper
    expect(contrastLevels(h)).toEqual({ low: 150, high: 205 });
  });

  it('leaves a flat picture alone', () => {
    const h = flat(256, 0);
    h[200] = 1000;
    expect(contrastLevels(h)).toEqual({ low: 0, high: 255 });
  });
});
