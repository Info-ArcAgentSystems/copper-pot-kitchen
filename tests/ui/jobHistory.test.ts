import { describe, expect, it } from 'vitest';
import { historyLines } from '../../src/ui/jobHistory';

const at = new Date(2026, 11, 1, 9, 14).toISOString(); // Tue 1 Dec, 09:14 local
const c = (field: string, oldValue: string | null, newValue: string | null, source: string | null = 'ui') => ({
  field,
  oldValue,
  newValue,
  changedAt: at,
  source,
});

describe('historyLines', () => {
  it('says what changed, from what, to what, and when', () => {
    expect(historyLines([c('guests', '20', '24')])).toEqual([
      { what: 'Guests 20 → 24', when: 'Tue 1 Dec, 09:14' },
    ]);
  });

  it('reads dates and times as he says them', () => {
    expect(historyLines([c('service_date', '2026-11-20', '2026-11-21')])[0]?.what).toBe(
      'Date Fri 20 Nov → Sat 21 Nov',
    );
    expect(historyLines([c('service_time', null, '19:00:00')])[0]?.what).toBe('Time not recorded → 19:00');
  });

  it('never guesses a name behind an id or a stored record', () => {
    expect(historyLines([c('customer_id', 'a', 'b')])[0]?.what).toBe('Customer changed');
    expect(historyLines([c('job_dishes.added', null, '{"recipe_id":"r"}')])[0]?.what).toBe('Dish added');
  });

  it('names where a change came from, unless it was the app itself', () => {
    expect(historyLines([c('guests', '1', '2', 'scan')])[0]?.when).toBe('Tue 1 Dec, 09:14 · via scan');
    expect(historyLines([c('guests', '1', '2', 'ui')])[0]?.when).toBe('Tue 1 Dec, 09:14');
  });
});
