/**
 * Scan a recipe card: photograph → review → confirm.
 *
 * The same three-step shell as the job sheet, and the same rule about who does
 * what. The model reports what it read; every name is matched HERE against the
 * owner's ingredients, by the same matcher Ask Sous uses.
 *
 * The section that matters is "kept by name". An ingredient whose quantity could
 * not be read is shown there — present, named, and carrying no number at all. It
 * is not an error state and the screen does not dress it as one: Rule 8 treats an
 * unmeasured item as a first-class thing to record, and a recipe with "seasoning"
 * and no figure is complete rather than half-entered.
 */

import { useState, type ReactNode } from 'react';
import { supabaseClient, supabaseDb } from '../../data/client';
import { ingredientRepository } from '../../data/repositories';
import { commitScannedRecipe } from '../../scan/commit';
import { parseRecipeCard } from '../../scan/parseImage';
import { notARecipeReason, reviewRecipeCard, type RecipeCardRead, type RecipeCardReview } from '../../scan/recipeCard';
import { rowsFromCard } from '../../scan/bulkIngredients';
import { AddAllIngredients } from './AddAllIngredients';
import { useKitchen } from '../../auth/kitchenState';
import type { KitchenId } from '../../engine/types';
import { toScaledDataUrl } from './scaleImage';
import { PhotoGate } from './PhotoGate';
import { Screen } from '../../ui/Screen';
import { useAsync } from '../../ui/useAsync';
import type { DataSource } from '../../ui/sourceState';
import { ReadFailed, ScanFile, ScanProgress, useReading } from './ScanProgress';

export function ScanRecipeCard(): ReactNode {
  const db = supabaseDb();
  const ingredients = useAsync(() => ingredientRepository(db).list(), []);

  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const reading = useReading();
  const [review, setReview] = useState<RecipeCardReview | null>(null);
  /** What the card said, kept so it can be checked again once new ingredients exist. */
  const [cardRead, setCardRead] = useState<RecipeCardRead | null>(null);
  const [adding, setAdding] = useState(false);
  const [addedNote, setAddedNote] = useState<string | null>(null);
  const { state: kitchen } = useKitchen();
  const kitchenId = (kitchen.status === 'ready' ? kitchen.membership.kitchenId : '') as KitchenId;
  const [saved, setSaved] = useState<string | null>(null);

  const sources: readonly DataSource[] = [
    {
      what: 'your ingredients',
      why: 'the scanner needs them to match what it reads',
      state: ingredients.state,
      reload: ingredients.reload,
    },
  ];

  const scan = async (file: File): Promise<void> => {
    const r = reading.begin(file);
    setBusy(true);
    setRefusal(null);
    setReview(null);
    setSaved(null);

    try {
      const base = import.meta.env.VITE_SUPABASE_URL ?? '';
      const session = await supabaseClient().auth.getSession();
      const token = session.data.session?.access_token ?? '';

      const image = await toScaledDataUrl(file);
      if (!r.live()) return;
      r.step({ stage: 'reading', of: 1, done: 0 });
      const reply = await parseRecipeCard(image, {
        url: `${base}/functions/v1/parse-image`,
        token,
      });
      if (!r.live()) return;
      r.step({ stage: 'checking', done: 1 });

      if (reply.kind === 'unresolved') {
        setRefusal(reply.reason);
        return;
      }

      // Matching happens here, never server-side. The model was never told which
      // ingredients exist.
      const notARecipe = notARecipeReason(reply.read);
      if (notARecipe !== null) {
        setRefusal(notARecipe);
        return;
      }
      setCardRead(reply.read);
      setReview(
        reviewRecipeCard(reply.read, {
          ingredients: ingredients.state.status === 'ready' ? ingredients.state.data : [],
        }),
      );
    } catch (cause) {
      if (r.live()) setRefusal(cause instanceof Error ? cause.message : 'Could not read that photo.');
    } finally {
      if (r.live()) {
        setBusy(false);
        r.end();
      }
    }
  };

  const startOver = (): void => {
    reading.forget();
    setBusy(false);
    setRefusal(null);
    setReview(null);
    setSaved(null);
    setCardRead(null);
    setAdding(false);
    setAddedNote(null);
  };

  /** Lines with a quantity whose ingredient isn't in his book: what "add them" offers. */
  const newLines =
    review === null
      ? []
      : rowsFromCard(
          review.components
            .filter((c) => c.ingredient.kind === 'new')
            .map((c) => ({ read: c.read, unit: c.unit as string })),
        );

  /** New ingredients now exist: check the same card again against the fresh list. */
  const recheck = async (note: string): Promise<void> => {
    if (cardRead === null) return;
    const fresh = await ingredientRepository(db).list();
    setReview(reviewRecipeCard(cardRead, { ingredients: fresh }));
    ingredients.reload();
    setAdding(false);
    setAddedNote(note);
  };

  const readFailed = refusal !== null && review === null && reading.lastFile !== null && reading.progress === null;

  /** The ONLY thing on this screen that writes. Rule 7's separate call. */
  const confirm = async (): Promise<void> => {
    if (review === null) return;

    setBusy(true);
    const result = await commitScannedRecipe(db, review);
    setBusy(false);

    if (result.ok) {
      setSaved(result.recipeId);
      setReview(null);
    } else {
      setRefusal(result.error);
    }
  };

  return (
    <Screen
      title="Scan a recipe card"
      description="Photograph the card. Nothing is saved until you have read it back and confirmed it."
    >

      {reading.progress === null && review === null && !readFailed && (
        <PhotoGate sources={sources} busy={busy} onFile={(file) => void scan(file)} />
      )}
      {reading.progress !== null && (
        <ScanProgress
          progress={reading.progress}
          onCancel={() => {
            reading.cancel();
            setBusy(false);
          }}
        />
      )}
      {readFailed && (
        <ReadFailed
          what="recipe card"
          reason={refusal ?? ''}
          onRetry={() => reading.lastFile !== null && void scan(reading.lastFile)}
          onOther={startOver}
        />
      )}
      {review !== null && reading.lastFile !== null && (
        <ScanFile name={reading.lastFile.name} what="card" busy={busy} onOther={startOver} />
      )}

      {refusal !== null && !readFailed && (
        <p className="error" role="alert">
          {refusal}
        </p>
      )}

      {saved !== null && <p className="muted">Saved. It is in your recipes now.</p>}

      {review !== null && !adding && newLines.length > 0 && (
        <div className="unresolved-block">
          <p>
            <strong>
              {newLines.length} line{newLines.length === 1 ? ' isn’t' : 's aren’t'} in your ingredients yet
            </strong>
            , so {newLines.length === 1 ? 'it would be' : 'they would be'} left off this recipe. Add{' '}
            {newLines.length === 1 ? 'it' : 'them'} here and the card is checked again.
          </p>
          <div className="actions">
            <button type="button" className="primary" disabled={busy} onClick={() => setAdding(true)}>
              Add {newLines.length} as ingredient{newLines.length === 1 ? '' : 's'}
            </button>
          </div>
        </div>
      )}

      {review !== null && adding && (
        <AddAllIngredients
          descriptions={[]}
          start={newLines}
          from="card"
          existing={ingredients.state.status === 'ready' ? ingredients.state.data : []}
          kitchenId={kitchenId}
          supplierId={null}
          onCancel={() => setAdding(false)}
          onDone={(result) =>
            void recheck(
              result.failed.length === 0
                ? `Added ${result.added.length} ingredient${result.added.length === 1 ? '' : 's'}. None has allergens recorded yet — check them in Library → Ingredients.`
                : `Added ${result.added.length}; ${result.failed.length} could not be saved (${result.failed.map((f) => f.name).join(', ')}).`,
            )
          }
        />
      )}

      {addedNote !== null && !adding && <p className="muted" role="status">{addedNote}</p>}

      {review !== null && !adding && (
        <RecipeDraft
          review={review}
          busy={busy}
          onDiscard={startOver}
          onConfirm={() => void confirm()}
        />
      )}
    </Screen>
  );
}

/**
 * THE DRAFT, laid out like the v3 job-sheet review: one card for the recipe
 * (label → value rows), one card for its lines (name left, amount right, what
 * will happen to it underneath), one box of things to know, and the two actions.
 *
 * The old screen stacked four headed sections and two amber boxes that repeated
 * each other. Worse, it never said the one thing that matters: a line whose
 * ingredient is not in Library is LEFT OFF the saved recipe (commit.ts only
 * keeps matched ingredients). Each line now says what happens to it, and the
 * button says so too.
 */
function RecipeDraft({
  review,
  busy,
  onDiscard,
  onConfirm,
}: {
  readonly review: RecipeCardReview;
  readonly busy: boolean;
  readonly onDiscard: () => void;
  readonly onConfirm: () => void;
}): ReactNode {
  const leftOff = review.components.filter((c) => c.ingredient.kind !== 'matched').length;
  const toSettle = review.gaps.length;

  const yieldText =
    review.yieldType === null
      ? null
      : review.yieldType === 'per_person'
        ? 'Per person'
        : review.portionsPerBatch === null
          ? null
          : `Batch of ${review.portionsPerBatch}${review.batchUnit === null ? '' : ` ${review.batchUnit}`}`;

  const status =
    toSettle > 0
      ? { text: `${toSettle} to settle`, cls: 'is-warn' }
      : leftOff > 0
        ? { text: `${leftOff} ${leftOff === 1 ? 'line' : 'lines'} left off`, cls: 'is-warn' }
        : { text: 'Ready to save', cls: 'is-confirmed' };

  return (
    <div className="scan-draft-wrap">
      <section className="scan-draft">
        <h2 className="scan-draft-head">
          <span>{review.name ?? 'Name not on the card'}</span>
          <span className={`status-pill ${status.cls}`}>{status.text}</span>
        </h2>
        <dl className="kv">
          <dt>Yield</dt>
          <dd className={yieldText === null ? 'muted' : 'num'}>{yieldText ?? 'Not read'}</dd>
          <dt>Course</dt>
          <dd className={review.course === null ? 'muted' : undefined}>
            {review.course === null
              ? 'Not on the card'
              : review.course.charAt(0).toUpperCase() + review.course.slice(1)}
          </dd>
          <dt>Method</dt>
          <dd className={review.method === null ? 'muted' : undefined}>
            {review.method === null ? 'Not on the card' : 'Read — saved with the recipe'}
          </dd>
        </dl>
      </section>

      <section className="scan-draft">
        <h2 className="scan-draft-head">
          <span>Ingredients</span>
          <span className="muted scan-draft-count">
            {review.components.length + review.unquantified.length}
          </span>
        </h2>
        <ul className="scan-lines">
          {review.components.map((c) => {
            const kept = c.ingredient.kind === 'matched';
            return (
              <li key={`q-${c.read}`}>
                <span className="scan-line-name">{c.read}</span>
                <span className="scan-line-qty num">
                  {c.qty} {c.unit}
                </span>
                <span className={`scan-line-note ${kept ? 'is-ok' : 'is-warn'}`}>
                  {c.ingredient.kind === 'matched'
                    ? 'In your ingredients'
                    : c.ingredient.kind === 'ambiguous'
                      ? `Matches ${(c.ingredient.matches ?? []).join(', ')} — left off until you choose`
                      : 'Not in your ingredients — left off this recipe'}
                </span>
              </li>
            );
          })}
          {review.unquantified.map((u) => (
            <li key={`u-${u.name}`}>
              <span className="scan-line-name">{u.name}</span>
              <span className="scan-line-qty muted">—</span>
              <span className="scan-line-note">
                {/* Rule 8: kept by name, no number invented. */}
                {u.reason.charAt(0).toUpperCase() + u.reason.slice(1)} — kept by name
              </span>
            </li>
          ))}
        </ul>
      </section>

      {toSettle > 0 && (
        <section className="needs-fixing">
          <h2>Needs settling before saving</h2>
          <ul>
            {review.gaps.map((g) => (
              <li key={g.field}>
                {g.label}
                {g.saw !== null && <span className="muted"> — saw “{g.saw}”</span>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {(review.warnings.length > 0 || leftOff > 0) && (
        <section className="unresolved-block">
          <h2>Before you save</h2>
          <ul>
            {leftOff > 0 && (
              <li>
                {leftOff} {leftOff === 1 ? 'line is' : 'lines are'} not in your ingredients, so{' '}
                {leftOff === 1 ? 'it' : 'they'} will be left off unless you add{' '}
                {leftOff === 1 ? 'it' : 'them'} first, with “Add as ingredients” at the top.
              </li>
            )}
            {review.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </section>
      )}

      <div className="scan-draft-actions">
        <button type="button" onClick={onDiscard} disabled={busy}>
          Discard
        </button>
        <button
          type="button"
          className="primary"
          disabled={busy || !review.readyToSave}
          onClick={onConfirm}
        >
          {busy
            ? 'Saving…'
            : leftOff > 0
              ? `Save without ${leftOff} ${leftOff === 1 ? 'line' : 'lines'}`
              : 'Save this recipe'}
        </button>
      </div>
      <p className="hint muted">Nothing is saved until you tap save. The scanner cannot save on its own.</p>
    </div>
  );
}
