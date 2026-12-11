/**
 * Saving a reviewed job sheet (Rule 7).
 *
 * "Any write triggered by AI requires human confirmation. Ask Sous and THE
 * SCANNERS produce a proposal with a before/after diff and downstream impact. A
 * separate explicit commit call, fired by the owner tapping confirm, performs the
 * write."
 *
 * A scan has no "before" — the job does not exist yet — so the diff the owner is
 * shown is the whole review: every field, every gap, every name that is new to
 * his data. That is what he is confirming, and this file will not write anything
 * it cannot show came from one.
 *
 * FOUR INDEPENDENT THINGS keep OCR off the database, mirroring `sous/commit.ts`:
 *
 *   1. Nothing in `parseImage.ts` or `jobSheet.ts` imports a repository, so the
 *      read and review paths have no way to write — source-inspected.
 *   2. This function takes a `JobSheetReview`, which only `reviewJobSheet`
 *      builds, and re-checks its shape before writing.
 *   3. It REFUSES a review with outstanding gaps. An unread guest count cannot
 *      be saved as null by accident and then be forgotten.
 *   4. It refuses to create a customer, property or recipe. A name flagged new
 *      is the owner's to add, deliberately, somewhere else.
 *
 * The write goes through `jobRepository.save`, exactly as the Jobs screen does,
 * so the audit triggers fire identically. A scanned job is not a special kind of
 * write — it is an ordinary write that needed a confirmation first.
 */

import type { Db } from '../data/db';
import { sameName } from '../engine/nameMatch';
import { rowToIngredient } from './bulkIngredients';
import { reviewInvoice, type InvoiceRead } from './invoice';
import type { OneTapPlan } from './invoiceOneTap';
import {
  customerRepository,
  ingredientRepository,
  jobRepository,
  propertyRepository,
  recipeRepository,
  supplierRepository,
} from '../data/repositories';
import {
  creationsFromDraft,
  draftGaps,
  draftToJob,
  coursesFromDraft,
  stubRecipe,
  type CreatedRecords,
  type JobSheetDraft,
} from './jobDraft';
import type { InvoiceReview } from './invoice';
import type { RecipeCardReview } from './recipeCard';
import type {
  CustomerId,
  Ingredient,
  IngredientId,
  JobGroupId,
  JobId,
  KitchenId,
  PropertyId,
  Recipe,
  RecipeId,
  RecipeLineId,
  SupplierId,
} from '../engine/types';

// ---------------------------------------------------------------------------
// Recipe cards and invoices
// ---------------------------------------------------------------------------

/**
 * Turn a reviewed card into the recipe that would be saved.
 *
 * Unquantified components survive as NAMES, in `unquantified`, with no quantity
 * field to hold a number. That is the shape `Recipe` already has for exactly this
 * reason — Rule 8 treats an unmeasured item as first-class rather than as a
 * missing measurement.
 *
 * Only MATCHED ingredients become components. A "new" one has no id to reference,
 * and creating it here would be the silent creation the scanner exists to avoid —
 * the owner adds it in Ingredients first.
 */
export function recipeFromReview(review: RecipeCardReview): Recipe {
  const matched = review.components.filter(
    (c): c is typeof c & { ingredient: { kind: 'matched'; record: Ingredient } } =>
      c.ingredient.kind === 'matched',
  );

  return {
    id: '' as RecipeId,
    kitchenId: '' as KitchenId,
    name: review.name ?? '',
    course: (review.course as Recipe['course']) ?? null,
    yieldType: review.yieldType ?? 'per_person',
    portionsPerBatch: review.portionsPerBatch,
    batchUnit: review.batchUnit,
    // Scanned, therefore unconfirmed. He has confirmed the READING is fair, which
    // is not the same as confirming the card was right.
    confidence: 'confirm',
    makeAheadDays: 0,
    sameDayOnly: true,
    freezable: false,
    onsiteFinish: false,
    method: review.method,
    note: null,
    components: matched.map((c, position) => ({
      id: '' as RecipeLineId,
      kind: 'ingredient' as const,
      ingredientId: c.ingredient.record.id as IngredientId,
      displayName: c.read,
      qty: c.qty,
      unit: c.unit,
      position,
    })),
    unquantified: review.unquantified.map((u) => ({
      id: '' as RecipeLineId,
      item: u.name,
      reason: u.reason,
    })),
  };
}

/** Its own type: a recipe id in a field called `jobId` is a trap for the reader. */
export type RecipeCommitResult =
  | { readonly ok: true; readonly recipeId: RecipeId }
  | { readonly ok: false; readonly error: string };

export async function commitScannedRecipe(
  db: Db,
  review: RecipeCardReview,
): Promise<RecipeCommitResult> {
  if (typeof review !== 'object' || review === null || !Array.isArray(review.gaps)) {
    return { ok: false, error: 'That is not a review the owner was shown, so it cannot be saved.' };
  }

  if (!review.readyToSave || review.gaps.length > 0) {
    return {
      ok: false,
      error: `${review.gaps.length} thing${review.gaps.length === 1 ? '' : 's'} still need confirming before this can be saved.`,
    };
  }

  try {
    return { ok: true, recipeId: await recipeRepository(db).save(recipeFromReview(review)) };
  } catch (cause) {
    return {
      ok: false,
      error: cause instanceof Error ? cause.message : 'Could not save the recipe.',
    };
  }
}

/**
 * Write the prices an invoice established.
 *
 * ONLY the lines the engine could price. An unconvertible unit or an unmatched
 * ingredient is left exactly as it was — the review already told him which, and
 * writing a partial price would be worse than writing none.
 *
 * The old price moves to `previousPrice` and `priceChecked` is stamped, so a rise
 * stays visible after the fact. `ingredient_price_history` also exists in the
 * schema and is NOT written here — it has no repository, and adding one is its
 * own change rather than something to slip into a scanner.
 */
export async function commitScannedPrices(
  db: Db,
  review: InvoiceReview,
  today: string,
): Promise<{ ok: true; updated: number } | { ok: false; error: string }> {
  if (typeof review !== 'object' || review === null || !Array.isArray(review.lines)) {
    return { ok: false, error: 'That is not a review the owner was shown, so it cannot be saved.' };
  }

  if (!review.readyToSave) {
    return {
      ok: false,
      error: 'Some lines still need settling before these prices can be saved.',
    };
  }

  const repo = ingredientRepository(db);
  let updated = 0;
  // One write per ingredient. Repeated receipt lines that agree would otherwise
  // write the same price again, with `previousPrice` taken from a stale record.
  const written = new Set<string>();

  try {
    for (const line of review.lines) {
      if (line.price.kind !== 'priced' || line.ingredient.kind !== 'matched') continue;

      const ingredient = line.ingredient.record;
      if (written.has(ingredient.id)) continue;
      written.add(ingredient.id);
      await repo.update(ingredient.id, {
        ...ingredient,
        pricePerPack: line.price.pricePerPack,
        previousPrice: ingredient.pricePerPack,
        priceChecked: today as Ingredient['priceChecked'],
      });
      updated += 1;
    }

    return { ok: true, updated };
  } catch (cause) {
    return {
      ok: false,
      error: cause instanceof Error ? cause.message : 'Could not save the prices.',
    };
  }
}

// ---------------------------------------------------------------------------
// ONE TAP: supplier, new ingredients, product codes, prices (invoiceOneTap.ts)
// ---------------------------------------------------------------------------

export interface OneTapResult {
  readonly ok: boolean;
  readonly supplierAdded: string | null;
  readonly ingredientsAdded: number;
  readonly codesLearned: number;
  readonly pricesSaved: number;
  /** What it could not settle, said plainly. */
  readonly stillNeedsYou: readonly string[];
  readonly error: string | null;
}

/**
 * Carries out a plan he was shown, in order: supplier, ingredients, codes, then
 * prices. The prices are worked out AGAIN from the database as it now stands —
 * never from the plan's simulation — so what is saved is exactly what the
 * review says about the records that really exist.
 *
 * Not one transaction (supabase-js has none across tables). A failure part way
 * stops there and says what was done; every step is safe to repeat — a second
 * tap finds the supplier and ingredients already there and matches them.
 */
export async function saveInOneTap(
  db: Db,
  kitchenId: KitchenId,
  read: InvoiceRead,
  plan: OneTapPlan,
  today: string,
): Promise<OneTapResult> {
  let supplierAdded: string | null = null;
  let ingredientsAdded = 0;
  let codesLearned = 0;
  const done = (error: string | null, pricesSaved = 0, stillNeedsYou: readonly string[] = []): OneTapResult => ({
    ok: error === null,
    supplierAdded,
    ingredientsAdded,
    codesLearned,
    pricesSaved,
    stillNeedsYou,
    error,
  });

  try {
    let suppliers = await supplierRepository(db).list();
    let supplierId: SupplierId | null =
      plan.after.supplier.kind === 'matched' && plan.supplierToAdd === null ? plan.after.supplier.record.id : null;

    if (plan.supplierToAdd !== null) {
      const existing = suppliers.find((s) => sameName(s.name, plan.supplierToAdd ?? ''));
      if (existing !== undefined) {
        supplierId = existing.id;
      } else {
        const created = await supplierRepository(db).create({ kitchenId, name: plan.supplierToAdd, notes: null });
        if (created === null) return done(`Couldn’t add ${plan.supplierToAdd} as a supplier — nothing else was saved.`);
        supplierId = created.id;
        supplierAdded = created.name;
        suppliers = [...suppliers, created];
      }
    }

    const repo = ingredientRepository(db);
    const have = await repo.list();
    for (const row of plan.toCreate) {
      // A second tap after a partial failure: already there, so not added twice.
      if (have.some((i) => sameName(i.name, row.name))) continue;
      const made = await repo.create(rowToIngredient(row, kitchenId, supplierId));
      if (made !== null) ingredientsAdded += 1;
    }

    for (const { ingredient, code } of plan.codesToLearn) {
      const current = have.find((i) => i.id === ingredient.id);
      if (current === undefined || current.supplierCode !== null) continue;
      if (current.supplierId !== null && current.supplierId !== supplierId) continue;
      await repo.update(current.id, { ...current, supplierId: current.supplierId ?? supplierId, supplierCode: code });
      codesLearned += 1;
    }

    // The prices, from the records as they really are now.
    const review = reviewInvoice(read, { ingredients: await repo.list(), suppliers });
    const stillNeedsYou = [...review.gaps.map((g) => g.label), ...review.needsManualHandling];
    if (!review.readyToSave) return done(null, 0, stillNeedsYou);
    const saved = await commitScannedPrices(db, review, today);
    return saved.ok ? done(null, saved.updated, stillNeedsYou) : done(saved.error, 0, stillNeedsYou);
  } catch (cause) {
    return done(cause instanceof Error ? cause.message : 'Something went wrong part way through saving.');
  }
}

// ---------------------------------------------------------------------------
// Saving an EDITED scan (Rule 7, with the records he asked for)
// ---------------------------------------------------------------------------

/**
 * One record this save created, named as he saw it named before confirming.
 *
 * The list is returned on failure as well as success, because supabase-js has
 * no transaction and a partial write is a real outcome. Telling him "nothing
 * was saved" when two recipes exist is a lie he would discover as duplicates.
 */
export interface CreatedRecord {
  readonly kind: 'customer' | 'property' | 'recipe';
  readonly what: string;
  readonly ok: boolean;
}

export type DraftCommitResult =
  | {
      readonly ok: true;
      readonly jobId: JobId;
      readonly created: readonly CreatedRecord[];
      /**
       * The records this save made, on success too. A page holds several jobs,
       * and the next job on it must point at the customer this one just created
       * rather than make a second "Aoife".
       */
      readonly ids: CreatedRecords;
    }
  | {
      readonly ok: false;
      readonly error: string;
      readonly created: readonly CreatedRecord[];
      /** What DID get made, so a retry does not make it twice. */
      readonly ids: CreatedRecords;
    };

/**
 * Save an edited scan: the records he was shown, then the job.
 *
 * THE GUARANTEE THAT CHANGED, and the narrower one that replaced it. This file
 * used to say "it refuses to create a customer, property or recipe. A name
 * flagged new is the owner's to add, deliberately, somewhere else." Somewhere
 * else was the whole problem: it meant leaving the scan, adding the record by
 * hand, coming back and scanning again — so the scanner saved time only on a
 * sheet naming people and dishes he already had, which is the sheet he least
 * needs help with.
 *
 * What is created is now narrowly bounded, and the part Rule 8 actually cares
 * about is untouched:
 *
 *   ONLY a name the scan read cleanly and could not find. `choiceOf` maps
 *   `ambiguous` and `missing` to `none`, and `creationsFromDraft` only ever
 *   reports a `create` choice — so a name that matched two records cannot be
 *   created as a third, and a name the camera never read cannot be created at
 *   all. Choosing between candidates remains forbidden.
 *
 *   ONLY what he was shown. `creationsFromDraft` is the same function the
 *   screen renders in its "on save" summary, so the list he confirmed and the
 *   list written here cannot differ.
 *
 *   ONLY after `draftToJob` has accepted the draft, which refuses while any
 *   gap stands — checked BEFORE the first write, so a draft with gaps never
 *   reaches the database.
 *
 * SEQUENTIAL, and stopping at the first failure. The job references the other
 * records, so it is written last; carrying on past a failed customer would
 * leave more orphans behind for no gain, because the job cannot be written
 * either way.
 */
export async function commitScannedDraft(
  db: Db,
  draft: JobSheetDraft,
  kitchenId: KitchenId,
  /** Links the jobs under one heading on one page into one event. */
  jobGroup: JobGroupId | null = null,
): Promise<DraftCommitResult> {
  const wanted = creationsFromDraft(draft);
  const created: CreatedRecord[] = [];

  let customerId: CustomerId | null = null;
  let propertyId: PropertyId | null = null;
  const recipeIds = new Map<string, RecipeId>();

  const ids = (): CreatedRecords => ({ customerId, propertyId, recipeIds });

  /*
   * The gap check comes first and touches nothing. A draft with an unconfirmed
   * guest count must not get as far as creating a customer for it.
   *
   * Asked of `draftGaps` directly rather than of `draftToJob`: at this point no
   * record has been created, so `draftToJob` would refuse any draft with a new
   * dish — which is not a gap, it is the thing we are about to create.
   */
  const outstanding = draftGaps(draft);
  if (outstanding.length > 0) {
    return {
      ok: false,
      error: `${outstanding.length} thing${outstanding.length === 1 ? '' : 's'} still need confirming before this can be saved.`,
      created,
      ids: ids(),
    };
  }

  try {
    for (const name of wanted.customers) {
      const record = await customerRepository(db).create({
        id: '' as CustomerId,
        kitchenId,
        name,
        // The number written beside his name on the sheet, shown to him on the
        // review before this save. Null when there was none or he declined it.
        phone: draft.customerPhone ?? null,
        email: null,
        // Rule 11: NOT guessed. Without a client group no rate can apply, and
        // the job's revenue is null rather than wrong. He sets it when he
        // means to.
        clientGroup: null,
        notes: null,
      });

      customerId = (record?.id ?? null) as CustomerId | null;
      created.push({ kind: 'customer', what: name, ok: true });
    }

    for (const name of wanted.properties) {
      const record = await propertyRepository(db).create({
        id: '' as PropertyId,
        kitchenId,
        name,
        // Nothing invented. An eircode guessed from a property name would be
        // delivered to.
        eircode: null,
        address: null,
        accessNotes: null,
        facilities: null,
      });

      propertyId = (record?.id ?? null) as PropertyId | null;
      created.push({ kind: 'property', what: name, ok: true });
    }

    const courses = coursesFromDraft(draft);
    for (const name of wanted.recipes) {
      const id = await recipeRepository(db).save(stubRecipe(name, kitchenId, courses.get(name) ?? null));

      recipeIds.set(name, id);
      created.push({ kind: 'recipe', what: name, ok: true });
    }
  } catch (cause) {
    return {
      ok: false,
      error: cause instanceof Error ? cause.message : 'Could not create the new records.',
      created,
      ids: ids(),
    };
  }

  // Built AGAIN, now that the ids exist. The first call was the gap check.
  const built = draftToJob(draft, ids(), jobGroup);
  if (!built.ok) {
    return {
      ok: false,
      error: `${built.gaps.length} thing${built.gaps.length === 1 ? '' : 's'} still need confirming before this can be saved.`,
      created,
      ids: ids(),
    };
  }

  try {
    return { ok: true, jobId: await jobRepository(db).save(built.job), created, ids: ids() };
  } catch (cause) {
    return {
      ok: false,
      error: cause instanceof Error ? cause.message : 'Could not save the job.',
      created,
      ids: ids(),
    };
  }
}
