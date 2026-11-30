/**
 * WHILE A PHOTO IS BEING READ. The wait is 5–15 seconds, long enough that a
 * line of grey text reads as "stuck". This shows that work is happening — an
 * indeterminate bar, never a made-up percentage, because nobody knows how far
 * along the model is — and how long it usually takes, so the wait has an end.
 *
 * Shared by every scanner, so they all wait the same way.
 */

import type { ReactNode } from 'react';

export function ReadingNote(): ReactNode {
  return (
    <div className="reading-note" role="status">
      <span className="reading-bar" aria-hidden="true" />
      <p className="muted">Reading it… usually 5–15 seconds. Nothing is saved until you check it.</p>
    </div>
  );
}
