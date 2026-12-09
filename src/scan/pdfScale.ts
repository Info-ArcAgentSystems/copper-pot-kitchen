/** The longest edge a photo is scaled to before it is sent (see scaleImage.ts). */
const MAX_EDGE = 1600;

/**
 * A shop's PDF receipt is often one long thin page. Scaled like a photo (longest
 * edge 1600) it comes out a couple of hundred pixels wide and the prices are
 * unreadable — so a page more than twice as tall as it is wide is scaled by its
 * WIDTH instead, up to a tall cap. A white receipt stays small as a JPEG.
 */
const TALL_WIDTH = 800;
const TALL_MAX_HEIGHT = 4000;

export function scaleFor(width: number, height: number): number {
  if (height / width <= 2) return MAX_EDGE / Math.max(width, height);
  return Math.min(TALL_WIDTH / width, TALL_MAX_HEIGHT / height);
}

