/**
 * One-tap answers on the scan review: a course for each new dish, a service
 * type for a booking that names none. Offered from his own words only.
 */
import { describe, expect, it } from 'vitest';
import { draftPage, withJob, type PageRead, type SittingRead } from '../../src/scan/page';
import { courseQuestions, serviceTypeChoices, setCourse } from '../../src/scan/pageAnswers';

const sitting = (over: Partial<SittingRead>): SittingRead => ({
  dayWritten: null, serviceDate: null, serviceTime: null, timeWording: null,
  serviceType: null, guests: null, guestsWording: null, dishes: [], dietaries: [],
  notes: null, uncertain: [],
  ...over,
});

const PAGE: PageRead = {
  pageHeader: 'WEEKEND 20/21 DEC 2026',
  blocks: [
    {
      customer: 'Mary', property: 'Tranquility House', phone: null,
      sittings: [
        sitting({ dayWritten: 'SAT 21ST', dishes: ['5 x Full Irish', '10 x Pancakes Regular', '2 x Pancakes GF'] }),
        sitting({ dayWritten: 'SAT 21ST', serviceType: 'Dinner', dishes: ['Cheesecake', 'Pancakes'] }),
        sitting({ dayWritten: 'SUN 22ND', serviceType: 'B.B.Q' }),
      ],
    },
  ],
  unplaced: [],
  uncertain: [],
};

let n = 0;
const page = draftPage(PAGE, { customers: [], properties: [], recipes: [] }, () => `g${(n += 1)}`);

describe('courseQuestions', () => {
  it('asks once per new dish for the whole page, listing its jobs', () => {
    expect(courseQuestions(page)).toEqual([
      { name: 'Full Irish', jobs: [0] },
      { name: 'Pancakes', jobs: [0, 1] },
      { name: 'Cheesecake', jobs: [1] },
    ]);
  });

  it('one tap answers every dish of that name, and the question goes', () => {
    const after = setCourse(page, 'Pancakes', 'breakfast');
    expect(courseQuestions(after).map((q) => q.name)).toEqual(['Full Irish', 'Cheesecake']);
    const courses = after.jobs.flatMap((j) => j.draft.dishes.map((d) => [d.read, d.course]));
    expect(courses).toEqual([
      ['Full Irish', null],
      ['Pancakes', 'breakfast'],
      ['Pancakes', 'breakfast'],
      ['Cheesecake', null],
      ['Pancakes', 'breakfast'],
    ]);
  });

  it('leaves a saved job alone', () => {
    const saved = { ...page, jobs: page.jobs.map((j, i) => (i === 0 ? { ...j, savedJobId: 'x' } : j)) };
    expect(courseQuestions(saved).map((q) => q.name)).toEqual(['Cheesecake', 'Pancakes']);
    const after = setCourse(saved, 'Pancakes', 'dessert');
    expect(after.jobs[0]?.draft.dishes.every((d) => (d.course ?? null) === null)).toBe(true);
  });
});

describe('serviceTypeChoices', () => {
  it('offers his rate-card types, then the ones set on the other bookings — one spelling each', () => {
    expect(serviceTypeChoices(page, 0, ['BBQ', 'Breakfast'])).toEqual(['BBQ', 'Breakfast', 'Dinner']);
  });

  it('offers nothing invented when he has no types anywhere', () => {
    const bare = withJob(withJob(page, 1, (d) => ({ ...d, serviceType: '' })), 2, (d) => ({ ...d, serviceType: '' }));
    expect(serviceTypeChoices(bare, 0, [])).toEqual([]);
  });
});
