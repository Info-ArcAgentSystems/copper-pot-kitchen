/**
 * One-tap answers for the scan's "Needs you" list — the questions a sheet
 * leaves open that he would otherwise fix later, job by job, in the Jobs form.
 *
 * Every function here OFFERS. Nothing is filled in until he taps, and nothing
 * is inferred from what a dish or a service is called (Rule 1): the choices
 * are his own words — his rate card, his saved menus, what he already set on
 * another job on the same page — or the four courses the app itself defines.
 */
import type { Course } from '../engine/types';
import { serviceTypeKey } from '../engine/menus';
import { createdName } from './jobDraft';
import type { PageDraft } from './page';

/** The four courses, in the order he reads a menu. The app's own vocabulary. */
export const COURSE_CHOICES: readonly { readonly value: Course; readonly label: string }[] = [
  { value: 'breakfast', label: 'Breakfast' },
  { value: 'main', label: 'Main' },
  { value: 'side', label: 'Side' },
  { value: 'dessert', label: 'Dessert' },
];

/** A recipe this page will CREATE that nobody has given a course yet. */
export interface CourseQuestion {
  readonly name: string;
  /** The unsaved jobs (0-based) it appears on. */
  readonly jobs: readonly number[];
}

/**
 * Each new dish on the page once — "Pancakes" on three bookings is one
 * question, not three — while no dish with that name has a course yet.
 */
export function courseQuestions(page: PageDraft): CourseQuestion[] {
  const order: string[] = [];
  const jobsOf = new Map<string, number[]>();
  const answered = new Set<string>();
  page.jobs.forEach((job, at) => {
    if (job.savedJobId !== null) return;
    for (const dish of job.draft.dishes) {
      if (dish.choice.kind !== 'create') continue;
      const name = createdName(dish.choice.name);
      if (name === '') continue;
      if (dish.course !== undefined && dish.course !== null) answered.add(name);
      const list = jobsOf.get(name);
      if (list === undefined) {
        order.push(name);
        jobsOf.set(name, [at]);
      } else if (!list.includes(at)) list.push(at);
    }
  });
  return order.filter((n) => !answered.has(n)).map((name) => ({ name, jobs: jobsOf.get(name) ?? [] }));
}

/** His tap: every unsaved dish on the page that will create `name` gets `course`. */
export function setCourse(page: PageDraft, name: string, course: Course): PageDraft {
  return {
    ...page,
    jobs: page.jobs.map((job) =>
      job.savedJobId !== null
        ? job
        : {
            ...job,
            draft: {
              ...job.draft,
              dishes: job.draft.dishes.map((d) =>
                d.choice.kind === 'create' && createdName(d.choice.name) === name ? { ...d, course } : d,
              ),
            },
          },
    ),
  };
}

/**
 * The service types to offer a job with none written: the types he already
 * uses (rate card and saved menus, passed in as `known`) and those set on the
 * other bookings of this page — one spelling each, his first. Empty when he
 * has none anywhere; the screen then offers a box to type one.
 */
export function serviceTypeChoices(page: PageDraft, at: number, known: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const onPage = page.jobs.filter((_, i) => i !== at).map((j) => j.draft.serviceType);
  for (const raw of [...known, ...onPage]) {
    const name = raw.trim();
    const key = serviceTypeKey(name);
    if (key === '' || seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}
