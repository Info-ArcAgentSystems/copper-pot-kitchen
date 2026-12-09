import { describe, expect, it } from 'vitest';
import { scaleFor } from '../../src/scan/pdfScale';

describe('scaleFor — how big a PDF page is drawn before it is read', () => {
  it('scales an A4 page like a photo: longest edge 1600', () => {
    expect(Math.round(842 * scaleFor(595, 842))).toBe(1600);
  });

  it('scales a long thin receipt by its width, so the prices stay legible', () => {
    const s = scaleFor(227, 1400);
    expect(Math.round(227 * s)).toBeGreaterThanOrEqual(600);
    expect(Math.round(1400 * s)).toBeLessThanOrEqual(4000);
  });
});
