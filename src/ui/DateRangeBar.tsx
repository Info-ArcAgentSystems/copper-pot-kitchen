/**
 * Which dates — a segmented control of common windows, the chosen range read
 * out in words, and the two date boxes only when he asks for them.
 *
 * Before: a "Dates" label, two date boxes and a row of chips, every screen. The
 * window is a FILTER, not data he is entering, and nine times in ten it is one
 * of the presets — so the presets lead (as in the v3 reference) and "Custom…"
 * opens the boxes for the tenth.
 *
 * Honest about state: the presets only SET the two dates, the readable range
 * under them always says exactly which dates are in force, and if the dates
 * match no preset (a range he typed, or one restored from before) Custom… is
 * the selected segment and the boxes stay open — never a preset lit up over
 * dates it does not describe.
 *
 * No DOM globals: compiled by the test build too.
 */

import { useState, type ReactNode } from 'react';
import { addDays, today } from './dateRange';
import { readableDate } from './jobLabel';

export interface RangePreset {
  readonly label: string;
  /** Narrow-phone wording, e.g. "7 days". The full label shows from 420px. */
  readonly shortLabel?: string;
  /** Days from today to the start and to the end. */
  readonly from: number;
  readonly to: number;
}

export function DateRangeBar({
  from,
  to,
  setFrom,
  setTo,
  presets,
  caption,
}: {
  readonly from: string;
  readonly to: string;
  readonly setFrom: (value: string) => void;
  readonly setTo: (value: string) => void;
  readonly presets: readonly RangePreset[];
  readonly caption?: string;
}): ReactNode {
  const now = today();
  const matching = presets.find((p) => from === addDays(now, p.from) && to === addDays(now, p.to));
  const [customOpen, setCustomOpen] = useState(false);
  const custom = customOpen || matching === undefined;

  const year = (iso: string): string => (/^\d{4}/.test(iso) ? ` ${iso.slice(0, 4)}` : '');
  const said = `${readableDate(from) ?? (from || 'no start')} – ${readableDate(to) ?? (to || 'no end')}${year(to)}`;

  return (
    <div className="date-range">
      <div className="segmented date-presets" role="group" aria-label="Dates">
        {presets.map((p) => (
          <button
            key={p.label}
            type="button"
            aria-pressed={!custom && matching === p}
            onClick={() => {
              setCustomOpen(false);
              setFrom(addDays(now, p.from));
              setTo(addDays(now, p.to));
            }}
          >
            <span className="seg-long">{p.label}</span>
            {p.shortLabel !== undefined && <span className="seg-short">{p.shortLabel}</span>}
          </button>
        ))}
        <button type="button" aria-pressed={custom} onClick={() => setCustomOpen(true)}>
          Custom…
        </button>
      </div>
      <p className="date-range-said num" aria-live="polite">
        {said}
      </p>
      {custom && (
        <div className="date-range-fields">
          <label className="date-range-field">
            <span className="visually-quiet">From</span>
            <input
              type="date"
              value={from}
              onChange={(e) => setFrom((e.currentTarget as unknown as { value: string }).value)}
            />
          </label>
          <span className="date-range-dash" aria-hidden="true">
            –
          </span>
          <label className="date-range-field">
            <span className="visually-quiet">To</span>
            <input
              type="date"
              value={to}
              onChange={(e) => setTo((e.currentTarget as unknown as { value: string }).value)}
            />
          </label>
        </div>
      )}
      {caption !== undefined && <p className="hint">{caption}</p>}
    </div>
  );
}

export const AHEAD: readonly RangePreset[] = [
  { label: 'Next 7 days', shortLabel: '7 days', from: 0, to: 7 },
  { label: 'Next 14 days', shortLabel: '14 days', from: 0, to: 14 },
  { label: 'Next 30 days', shortLabel: '30 days', from: 0, to: 30 },
];

export const BEHIND: readonly RangePreset[] = [
  { label: 'Last 7 days', shortLabel: '7 days', from: -7, to: 0 },
  { label: 'Last 30 days', shortLabel: '30 days', from: -30, to: 0 },
  { label: 'Last 90 days', shortLabel: '90 days', from: -90, to: 0 },
];
