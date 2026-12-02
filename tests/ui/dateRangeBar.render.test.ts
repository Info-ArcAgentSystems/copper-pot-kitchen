/**
 * The date bar never lights a preset over dates it does not describe.
 *
 * Presets lead and the boxes hide behind Custom…, so the one way this could
 * mislead is a "Next 7 days" segment shown as chosen while the list is really
 * filtered to some other range. Rendered through the real renderer (no DOM lib).
 */

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AHEAD, DateRangeBar } from '../../src/ui/DateRangeBar';
import { addDays, today } from '../../src/ui/dateRange';

const noop = (): void => undefined;
const render = (from: string, to: string): string =>
  renderToStaticMarkup(
    createElement(DateRangeBar, { from, to, setFrom: noop, setTo: noop, presets: AHEAD }),
  );
const pressed = (html: string): string[] =>
  [...html.matchAll(/aria-pressed="true"[^>]*>(?:<span class="seg-long">)?([^<]+)/g)].map(
    (m) => m[1] ?? '',
  );

describe('DateRangeBar', () => {
  it('a preset range selects that preset and keeps the boxes closed', () => {
    const html = render(today(), addDays(today(), 7));
    expect(pressed(html)).toEqual(['Next 7 days']);
    expect(html).not.toContain('type="date"');
  });

  it('a range matching no preset selects Custom… and shows the boxes', () => {
    const html = render(today(), addDays(today(), 9));
    expect(pressed(html)).toEqual(['Custom…']);
    expect(html).toContain('type="date"');
  });

  it('always says the range in force, in words', () => {
    expect(render('2026-11-27', '2026-12-03')).toContain('Fri 27 Nov – Thu 3 Dec 2026');
  });
});
