/**
 * A scanned job sheet the owner can FIX, on the screen he is already looking at.
 *
 * The scan used to be read-only, which made it a dead end rather than a
 * shortcut. `reviewJobSheet` raises a gap for any dietary wording on the sheet,
 * `readyToSave` is `gaps.length === 0`, and `commitScannedJob` refuses while a
 * gap stands — so a sheet mentioning an allergy, which is most real sheets,
 * could not be saved at all, because there was nowhere to clear it. The owner's
 * only route was to photograph the sheet, read the result, and then type the
 * whole job again on another screen.
 *
 * So the review's values drop into editable fields and he corrects what is
 * wrong in place. The gaps are then recomputed FROM THE DRAFT rather than from
 * the photograph.
 *
 * NOTHING ABOUT RULE 8 IS RELAXED BY THAT. What changes is who may fill a gap,
 * not whether one may be guessed:
 *
 *   `from` is the review, kept verbatim and never written to. The sheet's own
 *   words are the evidence, and he needs them beside the box to judge it.
 *
 *   No field is prefilled from another field, from today's date, or from the
 *   last job. An unread date is an EMPTY box, not the coming Saturday — the
 *   most tempting default in the whole app, right often enough to be trusted
 *   and wrong often enough to move a shopping list.
 *
 *   A name the review refused to resolve is not resolved here. Several
 *   candidates stays several candidates; `choice` is `none` and he picks.
 *
 * PURE. No React, no repositories, no network. Values in, values out.
 */

import type {
  Course,
  CustomerId,
  DietarySeverity,
  IsoDate,
  IsoTime,
  Job,
  JobDietaryId,
  JobDish,
  JobGroupId,
  JobId,
  KitchenId,
  PropertyId,
  Recipe,
  RecipeId,
} from '../engine/types';
import type { Gap, JobSheetReview, Resolved } from './jobSheet';

/**
 * What a record on the sheet turns into — pick one he has, or create one he
 * does not.
 *
 * A union rather than two nullable fields, because "picked AND to-create" is
 * not a state that should be expressible: it is how a scan ends up creating a
 * duplicate of someone already in the book.
 */
export type NameChoice =
  | { readonly kind: 'none' }
  | { readonly kind: 'existing'; readonly id: string; readonly name: string }
  | { readonly kind: 'create'; readonly name: string };

export interface NameDraft {
  /** Verbatim from the sheet. Never changed by editing — it is the evidence. */
  readonly read: string | null;
  /**
   * The candidates, when the read matched more than one. Naming them is an
   * answer; picking one would be a guess, so `choice` stays `none`.
   */
  readonly matches: readonly string[];
  readonly choice: NameChoice;
}

/**
 * A dish draft is a name draft plus the per-dish count read off the sheet
 * ("10 x Full Irish" → 10). Null when the sheet stated none, which leaves the
 * buffet split to derive it — the count is read here, never invented.
 */
export interface DishDraft extends NameDraft {
  readonly portions: number | null;
  /**
   * What the sheet wrote on the dish line ABOUT the dish ("gluten free",
   * "regular", "small portion"), saved as the dish's note on the job. His to
   * edit; never folded back into the recipe's name.
   */
  readonly note?: string | null;
  /**
   * The course a recipe CREATED by this save is created with — his tap on the
   * review, never inferred from the dish name (Rule 1). Null leaves it unset.
   * Ignored for a dish that picks an existing recipe.
   */
  readonly course?: Course | null;
}

/**
 * One dietary requirement off the sheet.
 *
 * Three of these four fields CANNOT come off a photograph, and the scanner does
 * not pretend otherwise:
 *
 *   dietType      Rule 1 — a list of diet names in `src/` is business data
 *   severity      Rule 9 — reading "severe" off the page is still the model
 *                 deciding an allergy's gravity, and defaulting to `info` would
 *                 quietly downgrade a nut allergy to a note
 *   excludesMeat  it splits a BBQ's meat count from its sides count, so a guess
 *                 here changes how much mince he buys
 *
 * `wording` is the fourth and the only one the sheet can supply. Rule 12: kept
 * exactly as written, never parsed, and never turned into a count (Rule 16).
 */
export interface DietaryDraft {
  readonly wording: string;
  readonly dietType: string;
  readonly severity: DietarySeverity | null;
  readonly excludesMeat: boolean;
}

export interface JobSheetDraft {
  /** The review this came from, untouched. The chips are derived against it. */
  readonly from: JobSheetReview;

  readonly customer: NameDraft;
  readonly property: NameDraft;
  /** Form text, so an empty box is empty rather than a zero or a null guess. */
  readonly serviceDate: string;
  readonly serviceTime: string;
  readonly serviceType: string;
  readonly guests: string;
  /** Rule 12 — his words for a vague count, kept whatever he types in the box. */
  readonly guestsWording: string | null;
  readonly dishes: readonly DishDraft[];
  readonly dietaries: readonly DietaryDraft[];
  readonly notes: string;
  /**
   * He has SAID the menu is not decided yet. A booking written as just "BBQ for
   * 13" is legitimate before the food is chosen, the same way a job with no
   * customer is — but only on his say-so, never because the scan found nothing.
   * The saved job has no dishes, so it adds nothing to shopping or prep, and the
   * anomaly scan's existing "no dishes on the menu" flag keeps it in view.
   */
  readonly menuToBeDecided?: boolean;
  /**
   * The phone number a customer CREATED by this save is created with — the
   * sheet's own words, or null when there was none or he said not to keep it.
   * Never used to change an existing customer; that is a separate tap.
   */
  readonly customerPhone?: string | null;
}

/** The records a save would create, named for him to read BEFORE he confirms. */
export interface Creations {
  readonly customers: readonly string[];
  readonly properties: readonly string[];
  readonly recipes: readonly string[];
}

/**
 * How a field's current value came about. DERIVED by comparing the box with
 * what the sheet said, never stored — two copies of this would drift, and the
 * chip would end up describing an edit that did not happen.
 */
export type FieldOrigin = 'scanned' | 'blank' | 'edited';

export function originOf(read: string | null, now: string): FieldOrigin {
  const sheet = read ?? '';

  if (now.trim() === sheet.trim()) return sheet.trim() === '' ? 'blank' : 'scanned';
  return 'edited';
}

/**
 * Words that stay lower case inside a tidied name, unless they come first.
 * Formatting only: no word is added, dropped, reordered or corrected.
 */
const SMALL_WORDS = new Set(['of', 'the', 'and', 'a', 'an', 'in', 'on', 'with', 'de', 'au', 'or']);

/**
 * The name a record will be CREATED under, when the sheet was written in
 * capitals. Notebook sheets are often all block capitals, and saving them
 * as read filled his library with "FULL IRISH" and "PANCAKES".
 *
 * Only an all-capitals read is touched — any lower-case letter means he wrote
 * the case himself, and it is kept exactly. Words with a dot, a digit or an
 * ampersand ("B.B.Q", "2KG", "M&S") are kept as written, since title-casing
 * them would change what they say. The sheet's own words stay verbatim in
 * `read`, shown beside the box as the evidence.
 */
export function tidyName(read: string): string {
  if (!/\p{L}/u.test(read) || /\p{Ll}/u.test(read)) return read;

  let first = true;
  return read.replace(/[^\s]+/g, (token) => {
    const isFirst = first;
    first = false;
    if (/[.\d&]/.test(token)) return token;

    const lower = token.toLowerCase();
    const core = lower.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '');
    if (!isFirst && SMALL_WORDS.has(core)) return lower;

    // Capitalise the first letter of each hyphen- or apostrophe-free part.
    return lower.replace(/(^|[-(\/"“])(\p{L})/gu, (_m, lead: string, ch: string) => lead + ch.toUpperCase());
  });
}

/**
 * The exact name a typed or tidied creation is saved, matched and settled
 * under. The box keeps his keystrokes (so a space can be typed); everything
 * downstream agrees on this one form.
 */
export const createdName = (name: string): string => name.trim().replace(/\s+/g, ' ');

/** A resolved name as a choice. Matched becomes picked; new becomes creatable. */
function choiceOf<T extends { id: string; name: string }>(resolved: Resolved<T>): NameChoice {
  switch (resolved.kind) {
    case 'matched':
      return { kind: 'existing', id: resolved.record.id, name: resolved.record.name };
    case 'new':
      // Read cleanly, simply not in his data. The ONE case where creating on
      // save is honest, because nothing was guessed to get here.
      return { kind: 'create', name: tidyName(resolved.read) };
    default:
      /*
       * `ambiguous` and `missing` both land here, and neither may be turned
       * into a creation. Creating a third "Byrne" because two already matched
       * is the worst of the three possible wrong answers.
       */
      return { kind: 'none' };
  }
}

const nameDraft = <T extends { id: string; name: string }>(resolved: Resolved<T>): NameDraft => ({
  read: resolved.kind === 'missing' ? null : resolved.read,
  matches: resolved.kind === 'ambiguous' ? resolved.matches : [],
  choice: choiceOf(resolved),
});

/** Empty string for an unread value — never a default, never another field. */
const box = (value: string | null): string => value ?? '';

export function draftFromReview(review: JobSheetReview): JobSheetDraft {
  return {
    from: review,
    customer: nameDraft(review.customer),
    property: nameDraft(review.property),
    serviceDate: box(review.serviceDate),
    serviceTime: box(review.serviceTime),
    serviceType: box(review.serviceType),
    // A figure the sheet stated plainly, as text for the box. Null stays empty:
    // `String(null)` would put the word "null" in front of him.
    guests: review.guests === null ? '' : String(review.guests),
    /*
     * Rule 12. Taken from the gap the review raised for it, because that is
     * where `reviewJobSheet` puts the wording — and it is kept even after he
     * fills the box, so the next person reading the job can see that the sheet
     * said "a few" and 18 was his answer to it.
     */
    guestsWording: review.gaps.find((g) => g.field === 'guests')?.saw ?? null,
    dishes: review.dishes.map((d) => ({
      ...nameDraft(d.resolved),
      portions: d.portions,
      note: d.note ?? null,
      course: null,
    })),
    dietaries: review.dietaries.map((d) => ({
      wording: d.wording,
      dietType: '',
      severity: null,
      excludesMeat: false,
    })),
    notes: box(review.notes),
  };
}

/** Whole numbers only, and nothing else — not a rounding, not a "probably". */
const guestCount = (text: string): number | null => {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  if (!/^[0-9]+$/.test(trimmed)) return null;
  return Number(trimmed);
};

/**
 * What still stands between this draft and a job — recomputed from the BOXES.
 *
 * This replaces `review.gaps` as the save gate. The review's gaps describe the
 * photograph; these describe what he has in front of him now, which is the only
 * thing he can act on.
 *
 * Deliberately NOT a gap any more: a dish with no recipe. It used to make the
 * sheet unsaveable; it is now a stub he is told about before he confirms, and
 * `creationsFromDraft` is what tells him.
 */
export function draftGaps(draft: JobSheetDraft): readonly Gap[] {
  const gaps: Gap[] = [];

  /*
   * ONLY AN AMBIGUITY BLOCKS A NAME.
   *
   * A job with no customer and no property is legitimate — Rule 8 stores null
   * rather than inventing a name, `Jobs.tsx` offers "No customer" as a real
   * option, and `prepView` labels such a job without complaint. Requiring one
   * here would make a sheet whose header the camera could not read unsaveable,
   * which is the defect this whole feature exists to remove.
   *
   * An AMBIGUITY is different, and it does block: the sheet named someone, two
   * of his records match, and saving with null would silently throw away a name
   * the camera read perfectly well.
   *
   * (Found by rewriting the Rule 7 guards onto this path: every fixture in
   * `jobDraft.test.ts` happened to have a matching customer, so requiring one
   * passed 33 tests.)
   */
  const nameGap = (field: string, label: string, name: NameDraft): void => {
    if (name.choice.kind !== 'none' || name.matches.length === 0) return;

    gaps.push({
      field,
      label: `${label} matches more than one record`,
      // The candidates. Naming them is an answer; picking one would be a guess.
      saw: name.matches.join(', '),
    });
  };

  nameGap('customer', 'The customer', draft.customer);
  nameGap('property', 'The property', draft.property);

  /*
   * The date blocks and the time does not.
   *
   * Without a date the job falls outside every range: it appears on no prep
   * day, in no shopping window, in no money total. It is saved and invisible,
   * which is worse than refused.
   *
   * A time is a detail of a day that is already placed — `anomalyScan` flags a
   * missing one, which is the right weight for it. And the service type is a
   * legitimate null under Rules 8 and 11: without it no rate matches, so
   * revenue stays blank rather than wrong. Neither is worth making a sheet
   * unsaveable for.
   */
  if (draft.serviceDate.trim() === '') {
    gaps.push({ field: 'serviceDate', label: 'The date is not set', saw: draft.from.serviceDate });
  }

  if (guestCount(draft.guests) === null) {
    gaps.push({
      field: 'guests',
      label: 'The guest count is not set',
      // Rule 12: his wording, if that is what is holding it up.
      saw: draft.guestsWording,
    });
  }

  // An empty menu blocks — until he says, explicitly, that it is not decided.
  if (draft.dishes.length === 0 && draft.menuToBeDecided !== true) {
    gaps.push({ field: 'dishes', label: 'No dishes were read', saw: null });
  }

  draft.dishes.forEach((dish, at) => {
    if (dish.choice.kind !== 'none') return;

    gaps.push({
      field: `dish:${at}`,
      label:
        dish.matches.length > 0
          ? `"${dish.read ?? ''}" matches more than one recipe`
          : 'A dish is not set',
      saw: dish.matches.length > 0 ? dish.matches.join(', ') : dish.read,
    });
  });

  /*
   * RULES 9 AND 12 TOGETHER. The wording came off the sheet; what kind of
   * requirement it is and how serious it is did not, and cannot. Until he has
   * said both, this requirement cannot be weighed against a dish — so it blocks
   * the save rather than being stored half-made.
   */
  draft.dietaries.forEach((dietary, at) => {
    const named = dietary.dietType.trim() !== '';
    if (named && dietary.severity !== null) return;

    gaps.push({
      field: `dietary:${at}`,
      label: named
        ? 'A dietary requirement needs its severity'
        : 'A dietary requirement needs naming and its severity',
      saw: dietary.wording,
    });
  });

  return gaps;
}

/**
 * Wording on the sheet that sounds like a serious allergy — "severe nut
 * allergy – EpiPen!", "anaphylactic", "coeliac". Only to put it FIRST and say it
 * loudly on the review; it decides nothing. He still names it and sets its
 * severity himself, and nothing is ever said to be safe (Rule 9).
 *
 * FOUND IN TESTING (16 Dec): "1 x severe nut allergy – EpiPen!" sat in the list
 * looking exactly like "a couple who don't eat pork".
 */
export function soundsSerious(wording: string | null): boolean {
  if (wording === null) return false;
  return /\b(sever\w*|anaphyla\w*|epi-?pens?|allerg\w*|coeliac|celiac|life[- ]threatening|nut|nuts|peanuts?|shellfish)\b/i.test(wording);
}

/** Deduplicated, in sheet order — a sheet listing a dish twice creates it once. */
const creations = (names: readonly string[]): readonly string[] => [...new Set(names)];

/**
 * The course each recipe this save CREATES will carry — from his taps on the
 * review. The first dish on the draft that names a course for a name wins;
 * a name nobody gave a course to is absent and is created with none.
 */
export function coursesFromDraft(draft: JobSheetDraft): ReadonlyMap<string, Course> {
  const out = new Map<string, Course>();
  for (const dish of draft.dishes) {
    if (dish.choice.kind !== 'create' || dish.course === undefined || dish.course === null) continue;
    const name = createdName(dish.choice.name);
    if (!out.has(name)) out.set(name, dish.course);
  }
  return out;
}

export function creationsFromDraft(draft: JobSheetDraft): Creations {
  const toCreate = (name: NameDraft): readonly string[] =>
    name.choice.kind === 'create' ? [createdName(name.choice.name)] : [];

  return {
    customers: creations(toCreate(draft.customer)),
    properties: creations(toCreate(draft.property)),
    recipes: creations(draft.dishes.flatMap(toCreate)),
  };
}

// ---------------------------------------------------------------------------
// From draft to the rows he is confirming
// ---------------------------------------------------------------------------

/** The ids minted for the records this save created, by the name created. */
export interface CreatedRecords {
  readonly customerId: CustomerId | null;
  readonly propertyId: PropertyId | null;
  readonly recipeIds: ReadonlyMap<string, RecipeId>;
}

/**
 * There is deliberately NO path from an incomplete draft to a `Job`.
 *
 * Returning a job with a null guest count and letting the commit catch it later
 * is exactly how an unconfirmed value gets written and then forgotten. The
 * gaps come back instead, which is also what the screen needs to show him.
 */
export type DraftToJob =
  | { readonly ok: true; readonly job: Job }
  | { readonly ok: false; readonly gaps: readonly Gap[] };

/** The id a choice resolves to, once the creations have been made. */
const idOf = (choice: NameChoice, created: string | null): string | null => {
  if (choice.kind === 'existing') return choice.id;
  if (choice.kind === 'create') return created;
  return null;
};

/**
 * `jobGroup` links the jobs written under one heading on one page into a single
 * event (the Friday BBQ and the Sunday breakfast at Pandoras Cottage). Null for
 * a lone job, which is what every caller passed before pages held several.
 */
export function draftToJob(
  draft: JobSheetDraft,
  created: CreatedRecords,
  jobGroup: JobGroupId | null = null,
): DraftToJob {
  const gaps = draftGaps(draft);
  if (gaps.length > 0) return { ok: false, gaps };

  /*
   * Every dish must resolve to a recipe id. A dish that does not is a GAP, not
   * a line to drop — which is the silent failure this replaces: `jobFromReview`
   * dropped any dish without a recipe, so a sheet of four unknown dishes saved
   * a job with an empty menu and no complaint.
   */
  const dishes: JobDish[] = [];
  const unresolvedDishes: Gap[] = [];

  draft.dishes.forEach((dish, position) => {
    const recipeId = idOf(
      dish.choice,
      dish.choice.kind === 'create'
        ? (created.recipeIds.get(createdName(dish.choice.name)) ?? null)
        : null,
    );

    if (recipeId === null) {
      unresolvedDishes.push({
        field: `dish:${position}`,
        label: 'A dish has no recipe to point at',
        saw: dish.read,
      });
      return;
    }

    dishes.push({
      id: '' as JobDish['id'],
      jobId: '' as JobId,
      recipeId: recipeId as RecipeId,
      /*
       * The count the sheet stated for THIS dish ("10 x Full Irish" → 10), read
       * and carried here verbatim. Null when the sheet gave none, which ASKS
       * `applyBuffetSplit` to derive portions from the guest count the way it
       * always has. Zero is never produced — it would mean "make none".
       */
      portions: dish.portions,
      // The sheet's own words about this dish, as he left them on the review.
      note: dish.note === undefined || dish.note === null || dish.note.trim() === '' ? null : dish.note.trim(),
      position,
    });
  });

  if (unresolvedDishes.length > 0) return { ok: false, gaps: unresolvedDishes };

  return {
    ok: true,
    job: {
      // Empty means "new" to `save_job`, which mints the id. Kitchen comes from
      // `my_kitchen_id()` inside the RPC, never from here.
      id: '' as JobId,
      kitchenId: '' as KitchenId,
      customerId: idOf(draft.customer.choice, created.customerId) as CustomerId | null,
      propertyId: idOf(draft.property.choice, created.propertyId) as PropertyId | null,
      jobGroup,
      serviceDate: draft.serviceDate.trim() as IsoDate,
      serviceTime: draft.serviceTime.trim() as IsoTime,
      serviceType: draft.serviceType.trim(),
      guests: guestCount(draft.guests),
      /*
       * FALSE, always, and unchanged by this feature. He confirmed the scan is
       * a fair reading of the sheet; that is not the same as confirming the
       * sheet was right, and conflating them ticks a box nobody ticked.
       */
      guestsConfirmed: false,
      meatEatingGuests: null,
      pricing: { kind: 'rate_card' },
      status: 'enquiry',
      notes: draft.notes.trim() === '' ? null : draft.notes.trim(),
      dishes,
      /*
       * RULE 12. The wording the sheet carried, kept as an `unresolved`
       * requirement — the one shape that is honest about it. Its presence
       * blocks exact purchase quantities until he allocates it to named guests,
       * which is precisely what it should do.
       *
       * The old path dropped these entirely. `severity` is non-null here only
       * because `draftGaps` refuses the draft until he has set it (Rule 9).
       */
      dietaries: draft.dietaries.flatMap((d) =>
        d.severity === null
          ? []
          : [
              {
                kind: 'unresolved' as const,
                id: '' as JobDietaryId,
                jobId: '' as JobId,
                dietType: d.dietType.trim(),
                severity: d.severity,
                excludesMeat: d.excludesMeat,
                details: null,
                // Rule 9: surfaced for review, never assigned by the system. He
                // picks a dish on the job screen, where he can see the menu.
                assignedRecipeId: null,
                originalWording: d.wording,
              },
            ],
      ),
      extras: [],
    },
  };
}

/**
 * A scanned dish name as a recipe — a NAME and nothing else.
 *
 * `confidence: 'missing'` rather than `'confirm'`. "Confirm" means it was read
 * from a card and should be checked; "missing" means nothing is known, which is
 * the truth about a name lifted off a menu line. Prep and Money read that to
 * MARK the line rather than drop it (decision: mark, don't filter).
 *
 * `course: null` because the sheet named a dish, not a course. Inferring "main"
 * from a dish name would be business data in `src/` (Rule 1) and would enter it
 * into a buffet split it was never part of.
 */
export function stubRecipe(name: string, kitchenId: KitchenId, course: Course | null = null): Recipe {
  return {
    id: '' as RecipeId,
    kitchenId,
    name,
    // Null unless HE tapped one on the review — never inferred from the name.
    course,
    yieldType: 'per_person',
    portionsPerBatch: null,
    batchUnit: null,
    confidence: 'missing',
    makeAheadDays: 0,
    sameDayOnly: true,
    freezable: false,
    onsiteFinish: false,
    method: null,
    note: null,
    // Decision: stays `[]`, not nullable. An empty component list is already
    // what makes the cost null and leaves the shopping line absent.
    components: [],
    unquantified: [],
  };
}
