/**
 * A JOB'S HISTORY, in words: "Guests 20 → 24 · Tue 1 Dec, 09:14".
 *
 * Every change to a job is already written to `job_changes` by database
 * triggers (Rules 10 and 14) — but until now nothing on screen ever showed it,
 * so a corrected guest count or a moved date left a trail nobody could see.
 *
 * PURE, and faithful to the row: a value is shown as recorded, a missing one as
 * "not recorded", and where the stored value is an id or a whole record (the
 * customer, a dish) the line says WHAT changed rather than guessing a name.
 * Who changed it is not shown: the trail records an account id, and in a
 * one-owner kitchen naming it adds nothing but a code.
 */

import { readableDate } from './jobLabel';

export interface JobChangeLike {
  readonly field: string;
  readonly oldValue: string | null;
  readonly newValue: string | null;
  readonly changedAt: string;
  readonly source: string | null;
}

export interface HistoryLine {
  readonly what: string;
  readonly when: string;
}

const shown = (v: string | null, as: (s: string) => string = (s) => s): string =>
  v === null || v === '' ? 'not recorded' : as(v);

const arrow = (label: string, c: JobChangeLike, as?: (s: string) => string): string =>
  `${label} ${shown(c.oldValue, as)} → ${shown(c.newValue, as)}`;

const date = (s: string): string => readableDate(s) ?? s;
const time = (s: string): string => s.slice(0, 5);
const yesNo = (s: string): string => (s === 'true' ? 'yes' : s === 'false' ? 'no' : s);

const CHILD: Record<string, string> = {
  job_dishes: 'Dish',
  job_dietaries: 'Dietary requirement',
  job_extras: 'Extra',
};

function describe(c: JobChangeLike): string {
  switch (c.field) {
    case 'guests':
      return arrow('Guests', c);
    case 'meat_eating_guests':
      return arrow('Meat-eaters', c);
    case 'guests_confirmed':
      return arrow('Guest count confirmed', c, yesNo);
    case 'service_date':
      return arrow('Date', c, date);
    case 'service_time':
      return arrow('Time', c, time);
    case 'service_type':
      return arrow('Service', c);
    case 'status':
      return arrow('Status', c);
    case 'customer_id':
      return 'Customer changed';
    case 'property_id':
      return 'Property changed';
    case 'notes':
      return 'Notes changed';
    case 'price':
    case 'price_source':
      return 'Price changed';
    case 'price_override':
      return 'Price typed in, replacing the rate card';
    default: {
      const [table, action] = c.field.split('.');
      const noun = table === undefined ? undefined : CHILD[table];
      if (noun !== undefined && action !== undefined) return `${noun} ${action}`;
      return `${c.field.replace(/_/g, ' ')} changed`;
    }
  }
}

function when(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const day = readableDate(
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
  );
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return day === null ? hm : `${day}, ${hm}`;
}

/** Newest first, as the repository already sorts them. */
export function historyLines(changes: readonly JobChangeLike[]): HistoryLine[] {
  return changes.map((c) => {
    const via = c.source !== null && c.source !== '' && c.source !== 'ui' ? ` · via ${c.source}` : '';
    return { what: describe(c), when: `${when(c.changedAt)}${via}` };
  });
}
