/**
 * Prep — the second derived screen.
 *
 * Same Rule 6 shape as Shopping: the plan is recomputed from jobs on every view
 * and only the tick persists. Nothing about the days, the tray counts or the
 * allocations is stored, so none of it can disagree with the jobs it came from.
 *
 * `tests/ui/derived.test.ts` covers this feature as well as Shopping, and fails if
 * it ever writes anything but its own tick.
 */

import { readableDate } from '../../ui/jobLabel';
import { useMemo, useState, type ReactNode } from 'react';
import { supabaseDb } from '../../data/client';
import {
  customerRepository,
  ingredientRepository,
  jobRepository,
  prepStateRepository,
  recipeRepository,
} from '../../data/repositories';
import { prepPlanByDay, productionBuckets } from '../../engine/production';
import { requirementsForRange } from '../../engine/shopping';
import { buildPrepView } from '../../ui/prepView';
import { EmptyState } from '../../ui/EmptyState';
import { useAsync } from '../../ui/useAsync';
import { Screen } from '../../ui/Screen';
import { SourceNotice } from '../../ui/SourceNotice';
import { sourceState, type DataSource } from '../../ui/sourceState';
import { useDateRange, type DateRange } from '../../ui/dateRange';
import { useKitchen } from '../../auth/kitchenState';
import { useUndoToast } from '../../ui/UndoToast';
import { tickedAt } from '../../ui/tickedAt';
import { useTickMotion } from '../../ui/tickMotion';
import type { IsoDate, KitchenId, RecipeId } from '../../engine/types';

/**
 * Which jobs are prepped for. Same rule as Shopping.
 *
 * `productionBuckets` already skips cancelled jobs itself, so that part is the
 * engine's and is deliberately not repeated here — two filters for one rule is two
 * places for it to drift.
 */
const PREPPABLE = new Set(['confirmed', 'in_prep']);



export function Prep({ range }: { range?: DateRange }): ReactNode {
  const db = supabaseDb();
  const { state: kitchenState } = useKitchen();

  // The hook is called unconditionally (rules of hooks); when Service passes a
  // range down, its value wins and the local one simply goes unused.
  const local = useDateRange();
  const { from, to } = range ?? local;

  const jobs = useAsync(() => jobRepository(db).list(), []);
  const recipes = useAsync(() => recipeRepository(db).list(), []);
  const ingredients = useAsync(() => ingredientRepository(db).list(), []);
  const customers = useAsync(() => customerRepository(db).list(), []);
  const ticks = useAsync(
    () => prepStateRepository(db).forRange(from as IsoDate, to as IsoDate),
    [from, to],
  );

  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const sources: readonly DataSource[] = [
    {
      what: 'your jobs',
      why: 'the plan is worked out from them every time you open it',
      state: jobs.state,
      reload: jobs.reload,
    },
    {
      what: 'your recipes',
      why: 'batch sizes and make-ahead days come from them',
      state: recipes.state,
      reload: recipes.reload,
    },
    {
      what: 'your ingredients',
      why: 'anything unquantified is checked against them',
      state: ingredients.state,
      reload: ingredients.reload,
    },
    {
      what: 'your customers',
      why: 'each batch says which job and customer it is for',
      state: customers.state,
      reload: customers.reload,
    },
    {
      what: 'what you have already prepped',
      why: 'it is how this list remembers what is done',
      state: ticks.state,
      reload: ticks.reload,
    },
  ];
  const loaded = sourceState(sources);
  const ready = loaded.kind === 'ready';

  const jobList = jobs.state.status === 'ready' ? jobs.state.data : [];

  /**
   * THE DERIVATION, and the one place Prep differs from Shopping.
   *
   * Shopping filters JOBS by service date. Prep must not, because prep happens
   * BEFORE service — `prepDateFor` is the service date minus `make_ahead_days`. A
   * job served on the 20th with three days of make-ahead is prepped on the 17th.
   * Filtering jobs to "served this week" would silently lose prep days that fall
   * inside the window for jobs served just outside it — which is exactly the work
   * he most needs warning about.
   *
   * So every preppable job goes into the engine, and the DAYS it returns are
   * filtered afterwards. The engine already keys buckets by prep date, so this is
   * a filter on its output, not a second derivation.
   */
  const view = useMemo(() => {
    if (!ready) return null;

    const recipeList = recipes.state.status === 'ready' ? recipes.state.data : [];
    const ingredientList = ingredients.state.status === 'ready' ? ingredients.state.data : [];
    const customerList = customers.state.status === 'ready' ? customers.state.data : [];
    const tickList = ticks.state.status === 'ready' ? ticks.state.data : [];

    const preppable = jobList.filter((j) => PREPPABLE.has(j.status));

    const allDays = prepPlanByDay(productionBuckets(preppable, recipeList));
    const days = allDays.filter((d) => d.prepDate >= from && d.prepDate <= to);

    // Gaps come from `requirementsForRange`, which already includes the production
    // gaps AND the scaling ones. An unquantified component is genuinely a prep
    // concern — he has to judge the seasoning at the stove — and taking the whole
    // set from one place keeps Prep and Shopping speaking the same vocabulary
    // rather than two that can drift.
    const gaps = requirementsForRange(preppable, recipeList, ingredientList).gaps;

    return buildPrepView(days, gaps, jobList, customerList, tickList, recipeList);
  }, [ready, jobList, recipes.state, ingredients.state, customers.state, ticks.state, from, to]);

  const setDone = async (
    recipeId: RecipeId,
    prepDate: IsoDate,
    done: boolean,
  ): Promise<boolean> => {
    if (kitchenState.status !== 'ready') return false;
    const key = `${recipeId} ${prepDate}`;
    setBusy(key);
    setError(null);

    try {
      await prepStateRepository(db).setDone(
        kitchenState.membership.kitchenId as KitchenId,
        recipeId,
        prepDate,
        done,
      );
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save that.');
      return false;
    } finally {
      setBusy(null);
    }
  };

  const { show, toast } = useUndoToast();
  const motion = useTickMotion();

  // Same shape as Shopping's tick: the move plays while the write runs, and the
  // line only lands in "Done" once the write has succeeded and is re-read.
  const tick = async (
    recipeId: RecipeId,
    name: string,
    prepDate: IsoDate,
    done: boolean,
  ): Promise<void> => {
    const key = `${recipeId} ${prepDate}`;
    const [ok] = await Promise.all([
      setDone(recipeId, prepDate, done),
      done ? motion.leave(key) : Promise.resolve(),
    ]);
    motion.settle(key, ok);
    if (!ok) return;
    ticks.reload();
    if (done) {
      show(`${name} done`, () => {
        void setDone(recipeId, prepDate, false).then((back) => {
          if (back) {
            motion.settle(key, true);
            ticks.reload();
          }
        });
      });
    } else {
      show(`${name} is back on the list`);
    }
  };

  const tickTime = (recipeId: RecipeId, prepDate: IsoDate): string | null => {
    const list = ticks.state.status === 'ready' ? ticks.state.data : [];
    const t = list.find((x) => x.recipeId === recipeId && x.prepDate === prepDate);
    return tickedAt(t?.updatedAt, new Date());
  };

  if (!ready) return <SourceNotice state={loaded} />;

  const nothing = view === null || view.days.length === 0;

  return (
    <Screen>
      {/* NO TITLE AND NO DESCRIPTION. `Service` above this renders both, and
          the segmented control names this view — three statements of the same
          word before any content. The dates caption says what the window means
          here, which is the only part this view has of its own. */}

      {error !== null && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      {nothing && view !== null && view.needsFixing.length === 0 && view.checkYourself.length === 0 && (
        <EmptyState
          title="Nothing to make in these days"
          description="Confirm a job and whatever its menu needs will appear here, on the day it should be made."
        />
      )}

      {view?.days.map((day) => (
        <section key={day.prepDate} className="prep-day">
          <h2>
            {readableDate(day.prepDate) ?? day.prepDate}
            {day.isToday && <span className="today"> today</span>}
          </h2>

          {/* STILL TO MAKE first, in the engine's order; DONE gathered beneath,
              with when. Tapping a done line puts it back. */}
          <ul className="records">
            {day.lines
              .filter((line) => !line.done)
              .map((line) => {
                const key = `${line.recipeId} ${day.prepDate}`;
                const leaving = motion.isLeaving(key);
                return (
                  <li key={key} className={`prep-line${motion.classFor(key)}`}>
                    <label className="check" {...motion.pointerProps}>
                      <input
                        type="checkbox"
                        checked={leaving}
                        disabled={busy === key || leaving}
                        onChange={(e) => {
                          void tick(line.recipeId, line.recipeName, day.prepDate, e.target.checked);
                        }}
                      />
                      <span className="num batch">
                        {line.batchLabel ?? `${line.portions} portions`}
                      </span>
                      <span className="prep-name">{line.recipeName}</span>
                    </label>

                    <span className="muted num prep-total">
                      {line.batchLabel === null ? '' : `${line.portions} portions`}
                      {/* Surplus is shown, never folded into the tray count — it is
                          real food he can plan around. */}
                      {line.surplus !== null && (
                        <>
                          {line.batchLabel === null ? '' : ' · '}
                          <span className="surplus">{line.surplus}</span>
                        </>
                      )}
                    </span>

                    {/* MARK, DON'T FILTER. The portions above are real work — people
                        are eating it — but there is nothing to buy and no cost, and
                        that has to be said beside the tray count rather than only in
                        the flags at the foot of the screen. */}
                    {line.stub !== null && <p className="unresolved">{line.stub}</p>}

                    {/* The per-job split. This is the reason a consolidated tray is
                        still usable: he has to know which portions go where. */}
                    <ul className="allocations">
                      {line.allocations.map((a) => (
                        <li key={a.label}>
                          <span className="num">{a.portions}</span> {a.label}
                        </li>
                      ))}
                    </ul>
                  </li>
                );
              })}
          </ul>

          {day.lines.some((line) => line.done) && (
            <>
              <h3 className="done-head">
                Done
                <span className="muted num"> · {day.lines.filter((line) => line.done).length}</span>
              </h3>
              <ul className="records">
                {day.lines
                  .filter((line) => line.done)
                  .map((line) => {
                    const key = `${line.recipeId} ${day.prepDate}`;
                    const when = tickTime(line.recipeId, day.prepDate);
                    return (
                      <li key={key} className={`prep-line done${motion.classFor(key)}`}>
                        <label className="check">
                          <input
                            type="checkbox"
                            checked
                            disabled={busy === key}
                            onChange={() => {
                              void tick(line.recipeId, line.recipeName, day.prepDate, false);
                            }}
                          />
                          <span className="num batch">
                            {line.batchLabel ?? `${line.portions} portions`}
                          </span>
                          <span className="prep-name">{line.recipeName}</span>
                        </label>
                        {when !== null && <span className="num ticked-at">✓ {when}</span>}
                      </li>
                    );
                  })}
              </ul>
            </>
          )}
        </section>
      ))}

      {view !== null && view.days.length > 0 && (
        // ARCHITECTURE.md records this ordering as a documented default, not the
        // owner's routine — only the slack step makes an operational claim, and
        // Paul has never said how he sequences a day. Presenting a guess as his own
        // method is the quiet kind of wrong, so the screen says whose it is.
        <p className="muted">
          Ordered by what is tightest first — anything made on the day it is served cannot be
          moved. That is our default, not your routine. Tell us if you work differently.
        </p>
      )}

      {view !== null && view.checkYourself.length > 0 && (
        <section className="unresolved-block">
          <h2>Check these yourself</h2>
          <p>These cannot be worked out from what is recorded. They need your eye, at the stove.</p>
          <ul>
            {view.checkYourself.map((item) => (
              <li key={item.label}>
                <strong>{item.label}</strong>
                <br />
                {item.why}
              </li>
            ))}
          </ul>
        </section>
      )}

      {view !== null && view.needsFixing.length > 0 && (
        <section className="needs-fixing">
          <h2>Needs fixing</h2>
          <p className="muted">
            Something is missing from your records, so these were left out of the plan above.
          </p>
          <ul>
            {view.needsFixing.map((flag) => (
              <li key={flag.label}>
                {flag.label} <span className="muted">— fix in {flag.where}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {toast}
    </Screen>
  );
}
