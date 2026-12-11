/**
 * A receipt photo as the model can actually read it — cropped to the paper,
 * widened, darkened, and cut between lines into a few pieces sent together.
 *
 * BROWSER ONLY (canvas). The decisions are in `scan/receiptLayout.ts`, where
 * they are tested; this file only moves pixels.
 */
import { contrastLevels, cutRows, inkBox, skewAngle } from '../../scan/receiptLayout';

/** Working size: big enough to keep a phone photo's small print. */
const WORK_EDGE = 3000;
/** The width each piece is sent at. The model shrinks the short side to 768. */
const OUT_WIDTH = 1000;
/** Blowing up a tiny crop adds no detail past this. */
const MAX_UPSCALE = 3;
/** A receipt longer than this many pieces is not one photo's worth. */
export const MAX_PIECES = 12;
/**
 * Each piece about 0.7 of its width tall — roughly 15–20 printed lines.
 *
 * FOUND LIVE: in pieces of ~35 lines the Aldi receipt read as 68 lines three
 * times running, never 69, with a different total each time — a run of seven
 * identical "POTATO WEDGES 750G" lines is exactly what a vision model miscounts.
 * Shorter pieces mean shorter runs.
 */
const PIECE_SHAPE = 0.7;

export async function receiptImages(file: File): Promise<string[]> {
  const bitmap = await createImageBitmap(file);
  try {
    const s = Math.min(1, WORK_EDGE / Math.max(bitmap.width, bitmap.height));
    const w = Math.round(bitmap.width * s);
    const h = Math.round(bitmap.height * s);
    const work = document.createElement('canvas');
    work.width = w;
    work.height = h;
    const wc = work.getContext('2d', { willReadFrequently: true });
    if (wc === null) throw new Error('This browser could not prepare the photo.');
    wc.drawImage(bitmap, 0, 0, w, h);
    const px = wc.getImageData(0, 0, w, h).data;

    const lum = new Uint8ClampedArray(w * h);
    for (let i = 0, p = 0; i < lum.length; i += 1, p += 4) {
      lum[i] = (299 * (px[p] ?? 0) + 587 * (px[p + 1] ?? 0) + 114 * (px[p + 2] ?? 0)) / 1000;
    }

    /*
     * "Ink" is a sharp step in brightness between neighbouring pixels. Print
     * is full of them; a shadow or a bright wall has almost none. (Counting
     * merely DARK pixels was tried first: it cropped to a shadow.)
     */
    const STEP = 40;
    const edge = new Uint8Array(w * h);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x + 1 < w; x += 1) {
        const i = y * w + x;
        if (Math.abs((lum[i] ?? 0) - (lum[i + 1] ?? 0)) > STEP) edge[i] = 1;
      }
    }
    const inkPerColumn: number[] = new Array<number>(w).fill(0);
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) inkPerColumn[x]! += edge[y * w + x] ?? 0;
    const inkPerRow = (x0: number, x1: number): number[] => {
      const out: number[] = [];
      for (let y = 0; y < h; y += 1) {
        let n = 0;
        for (let x = x0; x < x1; x += 1) n += edge[y * w + x] ?? 0;
        out.push(n);
      }
      return out;
    };

    const box = inkBox(inkPerColumn, inkPerRow, w, h);

    // Contrast from the paper only — the background would skew it.
    const histogram: number[] = new Array<number>(256).fill(0);
    for (let y = box.y; y < box.y + box.height; y += 1) {
      for (let x = box.x; x < box.x + box.width; x += 1) histogram[lum[y * w + x] ?? 0]! += 1;
    }
    const { low, high } = contrastLevels(histogram);

    const scale = Math.min(OUT_WIDTH / box.width, MAX_UPSCALE);
    const cw = Math.round(box.width * scale);
    const ch = Math.round(box.height * scale);
    const crop = document.createElement('canvas');
    crop.width = cw;
    crop.height = ch;
    const cc = crop.getContext('2d', { willReadFrequently: true });
    if (cc === null) throw new Error('This browser could not prepare the photo.');
    cc.imageSmoothingQuality = 'high';
    cc.drawImage(work, box.x, box.y, box.width, box.height, 0, 0, cw, ch);

    // Straighten: find the tilt from a sample of the print, then rotate it out.
    const sample = cc.getImageData(0, 0, cw, ch).data;
    const xs: number[] = [];
    const ys: number[] = [];
    const cut = low + (high - low) * 0.5;
    for (let y = 0; y < ch; y += 2) {
      for (let x = 0; x < cw; x += 2) {
        const p = (y * cw + x) * 4;
        const l = (299 * (sample[p] ?? 0) + 587 * (sample[p + 1] ?? 0) + 114 * (sample[p + 2] ?? 0)) / 1000;
        if (l < cut) {
          xs.push(x);
          ys.push(y);
        }
      }
    }
    const angle = skewAngle(xs, ys, ch);

    const ow = cw;
    const oh = ch;
    const out = document.createElement('canvas');
    out.width = ow;
    out.height = oh;
    const oc = out.getContext('2d', { willReadFrequently: true });
    if (oc === null) throw new Error('This browser could not prepare the photo.');
    oc.fillStyle = '#ffffff';
    oc.fillRect(0, 0, ow, oh);
    oc.translate(ow / 2, oh / 2);
    oc.rotate((-angle * Math.PI) / 180);
    oc.drawImage(crop, -ow / 2, -oh / 2);
    oc.setTransform(1, 0, 0, 1, 0, 0);

    // Grey, stretched: faint thermal print becomes dark print on white.
    const img = oc.getImageData(0, 0, ow, oh);
    const d = img.data;
    const ink: number[] = new Array<number>(oh).fill(0);
    for (let p = 0, i = 0; p < d.length; p += 4, i += 1) {
      const l = (299 * (d[p] ?? 0) + 587 * (d[p + 1] ?? 0) + 114 * (d[p + 2] ?? 0)) / 1000;
      const v = Math.max(0, Math.min(255, ((l - low) * 255) / (high - low)));
      d[p] = v;
      d[p + 1] = v;
      d[p + 2] = v;
      if (v < 128) ink[Math.floor(i / ow)]! += 1;
    }
    oc.putImageData(img, 0, 0);

    const cuts = cutRows(ink, Math.round(ow * PIECE_SHAPE));
    const edges = [0, ...cuts, oh].slice(0, MAX_PIECES + 1);
    const pieces: string[] = [];
    // Straightened, the blankest row IS the gap between two lines: no overlap,
    // so no line can be shown twice.
    for (let k = 0; k + 1 < edges.length; k += 1) {
      const top = edges[k] ?? 0;
      const bottom = k + 2 === edges.length ? oh : (edges[k + 1] ?? oh);
      const piece = document.createElement('canvas');
      piece.width = ow;
      piece.height = bottom - top;
      piece.getContext('2d')?.drawImage(out, 0, top, ow, bottom - top, 0, 0, ow, bottom - top);
      pieces.push(piece.toDataURL('image/jpeg', 0.85));
    }
    return pieces;
  } finally {
    bitmap.close();
  }
}
