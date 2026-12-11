/**
 * Where the paper is in a receipt photo, and where to cut a long one.
 *
 * WHY THIS EXISTS. A shop receipt is a long thin strip photographed on a table
 * or a wall: in a real Aldi photo it filled about a third of the picture's
 * width. The vision model is sent the WHOLE picture, which it shrinks until the
 * short side is 768 px — leaving the receipt a column ~200 px wide, five pixels
 * a character. The model did not refuse that; it guessed, and two scans of the
 * same receipt came back as two different confident lists.
 *
 * So the browser does what a person would: crops to the paper, makes it wide
 * enough to read, and cuts a long strip into pieces — between printed lines,
 * never through one — sent together, top to bottom, as one receipt.
 *
 * Pure: brightness arrays in, rectangles and row numbers out. The canvas work is
 * in `features/scan/receiptImages.ts`. Nothing here can make a figure up; the
 * worst it can do is crop badly, and a bad crop loses lines — which the
 * total check (`reconcileReason`) then refuses.
 */

export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** A moving average, so one stray speck doesn't count as a line of print. */
function smooth(values: readonly number[], radius: number): number[] {
  const out: number[] = [];
  let sum = 0;
  const r = Math.max(0, radius);
  for (let i = 0; i < values.length + r; i += 1) {
    if (i < values.length) sum += values[i] ?? 0;
    if (i - 2 * r - 1 >= 0) sum -= values[i - 2 * r - 1] ?? 0;
    if (i - r >= 0 && i - r < values.length) {
      const lo = Math.max(0, i - 2 * r);
      out.push(sum / (Math.min(values.length - 1, i) - lo + 1));
    }
  }
  return out;
}

/**
 * The span holding the print, on one axis: indices whose (smoothed) ink is at
 * least 12% of the busiest, joined across gaps narrower than `gap` (the space
 * between a description and its price), keeping the cluster with the most ink.
 * Null when there is no clear print to find.
 */
function inkSpan(ink: readonly number[], gap: number): { start: number; end: number } | null {
  const s = smooth(ink, Math.max(1, Math.round(ink.length * 0.005)));
  const peak = Math.max(0, ...s);
  if (peak <= 0) return null;
  const on = s.map((v) => v >= peak * 0.12);
  const clusters: { start: number; end: number; mass: number }[] = [];
  let i = 0;
  while (i < on.length) {
    if (!on[i]) {
      i += 1;
      continue;
    }
    let end = i;
    let mass = 0;
    let j = i;
    while (j < on.length) {
      if (on[j]) {
        end = j + 1;
        mass += s[j] ?? 0;
        j += 1;
      } else if (j - end < gap) {
        j += 1;
      } else break;
    }
    clusters.push({ start: i, end, mass });
    i = Math.max(j, end);
  }
  const best = clusters.reduce<(typeof clusters)[number] | null>(
    (a, c) => (a === null || c.mass > a.mass ? c : a),
    null,
  );
  return best === null ? null : { start: best.start, end: best.end };
}

/**
 * The printed area, from how many DARK pixels each column and each row holds.
 *
 * Found on the first try at this: paper is not reliably the brightest thing in
 * the photo — a white wall beside it was just as bright, and the crop took the
 * wall. Print is what marks the receipt, so the crop follows the ink.
 *
 * Cropped only when the print is a clear band: narrower than 92% of the photo
 * and wider than 8% of it. Otherwise that axis is left whole, because cropping
 * a guess could cut off the prices. A margin keeps edge glyphs whole.
 */
export function inkBox(
  inkPerColumn: readonly number[],
  inkPerRow: (x0: number, x1: number) => readonly number[],
  width: number,
  height: number,
): Box {
  const axis = (ink: readonly number[], size: number, gapShare: number): { start: number; end: number } => {
    const span = inkSpan(ink, Math.round(size * gapShare));
    if (span === null) return { start: 0, end: size };
    const length = span.end - span.start;
    if (length > size * 0.92 || length < size * 0.08) return { start: 0, end: size };
    const pad = Math.round(size * 0.03);
    return { start: Math.max(0, span.start - pad), end: Math.min(size, span.end + pad) };
  };

  const cols = axis(inkPerColumn, width, 0.08);
  const rows = axis(inkPerRow(cols.start, cols.end), height, 0.06);
  return { x: cols.start, y: rows.start, width: cols.end - cols.start, height: rows.end - rows.start };
}

/**
 * Where to cut a strip of `height` rows into pieces about `target` tall.
 *
 * Each cut lands on the BLANKEST row (fewest dark pixels — `inkPerRow`) within
 * a window around the target, which on a receipt is the gap between two
 * printed lines. No overlap: a line cut in two would be read twice or not at
 * all, and either way the total check refuses it rather than pricing it.
 * Returns the cut rows, ascending, not including 0 or `height`.
 */
export function cutRows(inkPerRow: readonly number[], target: number): number[] {
  const height = inkPerRow.length;
  const cuts: number[] = [];
  let from = 0;
  while (height - from > target * 1.25) {
    const aim = from + target;
    const lo = Math.max(from + Math.round(target * 0.7), 0);
    const hi = Math.min(from + Math.round(target * 1.15), height - 1);
    let best = aim;
    let bestInk = Number.POSITIVE_INFINITY;
    for (let r = lo; r <= hi; r += 1) {
      const ink = inkPerRow[r] ?? 0;
      // Ties go to the row nearest the aim, so pieces stay even.
      if (ink < bestInk || (ink === bestInk && Math.abs(r - aim) < Math.abs(best - aim))) {
        best = r;
        bestInk = ink;
      }
    }
    cuts.push(best);
    from = best;
  }
  return cuts;
}

/** The levels to stretch to full contrast: faint thermal print made dark. */
export function contrastLevels(histogram: readonly number[]): { low: number; high: number } {
  const total = histogram.reduce((a, b) => a + b, 0);
  if (total === 0) return { low: 0, high: 255 };
  const at = (fraction: number): number => {
    let seen = 0;
    for (let v = 0; v < histogram.length; v += 1) {
      seen += histogram[v] ?? 0;
      if (seen >= total * fraction) return v;
    }
    return 255;
  };
  const low = at(0.01);
  const high = at(0.95);
  return high - low < 40 ? { low: 0, high: 255 } : { low, high };
}

/**
 * How far the print is tilted, in degrees, from the positions of its ink.
 *
 * A photo is never square to the receipt. Tilted, there is no blank row to cut
 * along — every row grazes some line — so a cut clips a price, or a sliver of
 * overlap shows half a line twice. Straightened, the gaps between lines are
 * clean. The angle is the one at which the ink falls into the sharpest rows
 * (the largest sum of squared row counts), tried every quarter degree to ±6°.
 * Points are (x, y) of dark pixels; a sample is plenty.
 */
export function skewAngle(xs: readonly number[], ys: readonly number[], height: number): number {
  if (xs.length < 50) return 0;
  let best = 0;
  let bestScore = -1;
  const bins = new Map<number, number>();
  for (let tenths = -60; tenths <= 60; tenths += 2.5) {
    const a = (tenths / 10) * (Math.PI / 180);
    const sin = Math.sin(a);
    const cos = Math.cos(a);
    bins.clear();
    for (let i = 0; i < xs.length; i += 1) {
      const row = Math.round((ys[i] ?? 0) * cos - (xs[i] ?? 0) * sin);
      bins.set(row, (bins.get(row) ?? 0) + 1);
    }
    let score = 0;
    for (const n of bins.values()) score += n * n;
    // Ties go to the smaller tilt: never rotate on no evidence.
    if (score > bestScore || (score === bestScore && Math.abs(tenths) < Math.abs(best * 10))) {
      bestScore = score;
      best = tenths / 10;
    }
  }
  void height;
  return best;
}
