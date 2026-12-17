/**
 * The dashboard — what the owner sees when he opens the app.
 *
 * DERIVED ON EVERY VIEW (Rule 6), and the strictest case of it in the app:
 * shopping, prep and packing each persist the owner's tick, and this persists
 * nothing at all. There is no repository write anywhere on this screen, and
 * `tests/ui/derived.test.ts` holds it to that.
 *
 * The arithmetic is all in `dashboardView.ts`, which itself does none — it calls
 * the engine and arranges the answers. This file renders them.
 *
 * ORDERED BY WHAT HE ASKS FIRST, not by what is easiest to compute: what is
 * coming, what is wrong with it, what he has to buy, what it is worth, and — last,
 * because it is a housekeeping matter rather than an operational one — whether his
 * data is backed up.
 */

import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { supabaseDb } from '../../data/client';
import {
  clientRateRepository,
  customerRepository,
  ingredientRepository,
  jobRepository,
  prepStateReader,
  recipeRepository,
  stockRepository,
} from '../../data/repositories';
import { prepPlanByDay, productionBuckets } from '../../engine/production';
import { buildPrepView } from '../../ui/prepView';
import { buildDashboardView } from '../../ui/dashboardView';
import { needsYou } from '../../ui/needsYou';
import { readableDate } from '../../ui/jobLabel';
import { BACKUP_STORAGE_KEY } from '../../ui/backup';
import { AHEAD, DateRangeBar } from '../../ui/DateRangeBar';
import { Panel, PanelBlock, PanelRow } from '../../ui/Panel';
import { formatMoney } from '../../ui/form';
import { useAsync } from '../../ui/useAsync';
import { Screen } from '../../ui/Screen';
import { SourceNotice } from '../../ui/SourceNotice';
import { sourceState, type DataSource } from '../../ui/sourceState';
import type { Cents, IsoDate } from '../../engine/types';

const today = (): string => new Date().toISOString().slice(0, 10);

/**
 * What this device remembers about its last backup.
 *
 * Read here rather than in `ui/backup.ts`: that module is compiled without DOM
 * types so it can be tested under plain Node, and `localStorage` is a browser
 * global. The KEY is shared from there, so the two screens that read it cannot
 * drift apart.
 */
function readSavedBackup(): { fingerprint: string; at: string } | null {
  try {
    const raw = localStorage.getItem(BACKUP_STORAGE_KEY);
    if (raw === null) return null;

    const parsed = JSON.parse(raw) as { fingerprint?: unknown; at?: unknown };
    return typeof parsed.fingerprint === 'string' && typeof parsed.at === 'string'
      ? { fingerprint: parsed.fingerprint, at: parsed.at }
      : null;
  } catch {
    // A corrupt or unavailable store is "no backup recorded", never a crash on
    // the screen the app opens to.
    return null;
  }
}

const addDays = (date: string, days: number): string => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/**
 * Readiness as a ring and a percentage, from the engine's met / total — the
 * same two numbers written beside it in words. Green only when complete.
 */
function ReadinessRing({ met, total }: { met: number; total: number }): ReactNode {
  const share = total === 0 ? 0 : met / total;
  const r = 18;
  const around = 2 * Math.PI * r;
  return (
    <span className={`ring${met === total && total > 0 ? ' is-done' : ''}`} aria-hidden="true">
      <svg width="48" height="48" viewBox="0 0 48 48">
        <circle className="ring-track" cx="24" cy="24" r={r} />
        <circle
          className="ring-fill"
          cx="24"
          cy="24"
          r={r}
          strokeDasharray={`${share * around} ${around}`}
        />
      </svg>
      <span className="ring-label num">{Math.round(share * 100)}%</span>
    </span>
  );
}

/** A figure, or a stated absence in the same size — never a zero standing in. */
function Figure({ label, value }: { label: string; value: string | null }): ReactNode {
  return (
    <div>
      <dt>{label}</dt>
      {value === null ? <dd className="unresolved">not known</dd> : <dd className="num">{value}</dd>}
    </div>
  );
}

/** How many "Needs you" items show before "Show more" — enough for the worst, short enough to read. */
const NEEDS_FIRST = 5;

export function Dashboard(): ReactNode {
  const [showAllNeeds, setShowAllNeeds] = useState(false);
  const db = supabaseDb();
  const jobs = useAsync(() => jobRepository(db).list(), []);
  const recipes = useAsync(() => recipeRepository(db).list(), []);
  const ingredients = useAsync(() => ingredientRepository(db).list(), []);
  const customers = useAsync(() => customerRepository(db).list(), []);
  const rates = useAsync(() => clientRateRepository(db).list(), []);
  const stock = useAsync(() => stockRepository(db).list(), []);
  const prepTicks = useAsync(
    () => prepStateReader(db).forRange(today() as IsoDate, today() as IsoDate),
    [],
  );

  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(() => addDays(today(), 7));

  const sources: readonly DataSource[] = [
    {
      what: 'your jobs',
      why: 'every figure on this screen is counted from them',
      state: jobs.state,
      reload: jobs.reload,
    },
    {
      what: 'your recipes',
      why: 'they turn a job into portions, batches and shopping',
      state: recipes.state,
      reload: recipes.reload,
    },
    {
      what: 'your ingredients',
      why: 'the outstanding shopping figure is counted in them',
      state: ingredients.state,
      reload: ingredients.reload,
    },
    {
      what: 'your customers',
      why: 'a job is listed under the customer it belongs to',
      state: customers.state,
      reload: customers.reload,
    },
    {
      what: 'your rate card',
      why: 'revenue is priced from it',
      state: rates.state,
      reload: rates.reload,
    },
    {
      what: 'what you have in stock',
      why: 'it comes off what still needs buying',
      state: stock.state,
      reload: stock.reload,
    },
    {
      what: 'today’s prep ticks',
      why: 'they say how much of today’s prep is done',
      state: prepTicks.state,
      reload: prepTicks.reload,
    },
  ];
  const loaded = sourceState(sources);
  const ready = loaded.kind === 'ready';

  /**
   * THE DERIVATION. Runs on every render, from the jobs, every time.
   *
   * `useMemo` is a render optimisation over inputs already in memory, not a cache
   * of the result. Nothing here is written down — there is no stored summary that
   * can disagree with the jobs it came from.
   */
  const view = useMemo(() => {
    if (!ready) return null;

    return buildDashboardView({
      jobs: jobs.state.status === 'ready' ? jobs.state.data : [],
      recipes: recipes.state.status === 'ready' ? recipes.state.data : [],
      ingredients: ingredients.state.status === 'ready' ? ingredients.state.data : [],
      customers: customers.state.status === 'ready' ? customers.state.data : [],
      rates: rates.state.status === 'ready' ? rates.state.data : [],
      stock: stock.state.status === 'ready' ? stock.state.data : [],
      from,
      to,
      today: today(),
      savedBackup: readSavedBackup(),
    });
  }, [ready, jobs.state, recipes.state, ingredients.state, customers.state, rates.state, stock.state, from, to]);

  /*
   * TODAY'S PREP, as progress. The Prep screen's own derivation — the same
   * engine calls and the same view builder — narrowed to today, then counted:
   * how many lines, how many ticked. Nothing here is a new calculation, so the
   * bar can never disagree with the list it opens.
   */
  const prepToday = useMemo(() => {
    if (!ready) return null;
    const jobList = jobs.state.status === 'ready' ? jobs.state.data : [];
    const recipeList = recipes.state.status === 'ready' ? recipes.state.data : [];
    const preppable = jobList.filter((j) => j.status === 'confirmed' || j.status === 'in_prep');
    const days = prepPlanByDay(productionBuckets(preppable, recipeList)).filter(
      (d) => d.prepDate === today(),
    );
    const view = buildPrepView(
      days,
      [],
      jobList,
      customers.state.status === 'ready' ? customers.state.data : [],
      prepTicks.state.status === 'ready' ? prepTicks.state.data : [],
      recipeList,
    );
    const lines = view.days.flatMap((d) => d.lines);
    return { total: lines.length, done: lines.filter((l) => l.done).length };
  }, [ready, jobs.state, recipes.state, customers.state, prepTicks.state]);

  /*
   * THIS LINE USED TO SAY "Loading…" FOREVER.
   *
   * It was `if (!ready || view === null)` over a boolean that is false while
   * loading AND false after a failed read, on the screen the app opens to. Six
   * reads, any one of which could leave the owner looking at a word that was
   * not true, with the reason sitting unused in `useAsync`.
   */
  if (!ready) return <SourceNotice state={loaded} title="Today" />;

  /*
   * Ready, so the derivation ran and `view` is an object. Separated from the
   * line above rather than folded into it — `!ready || view === null` is how a
   * failed read borrowed the word "loading" in the first place, and a bare
   * `<SourceNotice>` here would render NOTHING, since a ready state has nothing
   * to say. Unreachable, and said out loud anyway.
   */
  if (view === null) {
    return (
      <Screen title="Today">
        <p className="error" role="alert">
          Today’s figures could not be worked out. Your data is fine — this is a fault in the
          app.
        </p>
      </Screen>
    );
  }

  const money = view.money;
  const needs = needsYou(view);

  /* Guests booked: RECORDED guest counts added up, and the jobs without one
     counted separately — a missing count is never added in as zero. */
  const covers = view.nextJobs.reduce(
    (acc, n) =>
      n.job.guests === null
        ? { ...acc, missing: acc.missing + 1 }
        : { ...acc, total: acc.total + n.job.guests, counted: acc.counted + 1 },
    { total: 0, counted: 0, missing: 0 },
  );

  /* Jobs in these dates that aren't confirmed (enquiries, mostly): the honest
     difference between the two counts the view already holds, never a guess. */
  const notConfirmed = Math.max(0, view.window.jobCount - view.nextJobs.length);

  return (
    <Screen
      title="Today"
      icon="home"
      description="How the coming days look, and what needs you now."
    >
      {/* The one blue action on Today, as on every list: start a job. */}
      <p className="today-actions">
        <Link className="today-add" to="/jobs?new">
          Add a job
        </Link>
      </p>
      {/* The SAME date control as Service and Money. */}
      <DateRangeBar from={from} to={to} setFrom={setFrom} setTo={setTo} presets={AHEAD} />

      {/* ------------------------------------------------------------------
          COMING UP — the dates at a glance, in one panel (17 Dec). With no
          confirmed job, ONE empty state that says what to do, not four cards
          of zeros. Each figure is one the engine already worked out; an
          unknown is said in words, never a zero standing in for it.
          ------------------------------------------------------------------ */}
      <Panel title="Coming up" description="Confirmed jobs in these dates.">
        {view.nextJobs.length === 0 ? (
          <PanelBlock>
            <p>
              <strong>No confirmed jobs in these dates.</strong>{' '}
              {notConfirmed > 0
                ? `${notConfirmed} more ${notConfirmed === 1 ? 'is' : 'are'} in these dates but not confirmed yet. Confirm one and its shopping, prep and packing appear here.`
                : 'Add a job, or scan a job sheet, and it appears here once confirmed.'}
            </p>
            {notConfirmed > 0 && (
              <p>
                <Link className="qlink" to="/jobs">
                  See the {notConfirmed} not confirmed
                </Link>
              </p>
            )}
          </PanelBlock>
        ) : (
          <>
            <PanelRow
              label="Confirmed jobs"
              hint={`${view.window.jobCount} in these dates, enquiries included`}
            >
              <p className="panel-figure num">{view.nextJobs.length}</p>
            </PanelRow>
            <PanelRow
              label="Guests booked"
              hint={
                covers.missing > 0
                  ? `${covers.missing} job${covers.missing === 1 ? ' has' : 's have'} no guest count yet`
                  : 'Across the confirmed jobs'
              }
            >
              {covers.counted === 0 && covers.missing > 0 ? (
                <p className="unresolved">not known</p>
              ) : (
                <p className="panel-figure num">{covers.total}</p>
              )}
            </PanelRow>
            <PanelRow
              label="Revenue"
              hint={
                money.revenue.unpriced > 0
                  ? `${money.revenue.unpriced} job${money.revenue.unpriced === 1 ? '' : 's'} not priced yet`
                  : 'In these dates'
              }
            >
              {money.revenue.total === null ? (
                <p className="unresolved">not known</p>
              ) : (
                <p className="panel-figure num">{formatMoney(money.revenue.total as Cents)}</p>
              )}
            </PanelRow>
          </>
        )}
        {/* Only on a day with prep to do — an empty bar would be a chart of nothing. */}
        {prepToday !== null && prepToday.total > 0 && (
          <PanelBlock>
            <Link className="tile prep-today" to="/service/prep">
              <span className="prep-today-text num">
                Today’s prep · {prepToday.done} of {prepToday.total} done
              </span>
              <span
                className="prep-today-bar"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={prepToday.total}
                aria-valuenow={prepToday.done}
                aria-label="Today’s prep"
              >
                <i style={{ inlineSize: `${(prepToday.done / prepToday.total) * 100}%` }} />
              </span>
              <span className="tile-go">Open prep</span>
            </Link>
          </PanelBlock>
        )}
      </Panel>

      {/* ------------------------------------------------------------------
          NEEDS YOU — what stops a job being ready, worst first, each with ONE
          place to fix it. Ordered and worded by `needsYou`. An empty list says
          what it means: nothing was found, not "everything is fine".
          ------------------------------------------------------------------ */}
      <Panel
        title="Needs you"
        description="What stops a job being ready, worst first."
        footer={
          !showAllNeeds && needs.length > NEEDS_FIRST ? (
            <button type="button" className="link" onClick={() => setShowAllNeeds(true)}>
              Show {needs.length - NEEDS_FIRST} more
            </button>
          ) : undefined
        }
      >
        <PanelBlock>
          {needs.length === 0 ? (
            <p className="muted">
              Nothing found to fix in these dates — every confirmed job is priced, costed and
              shoppable.
            </p>
          ) : (
            <ol className="needs">
              {(showAllNeeds ? needs : needs.slice(0, NEEDS_FIRST)).map((n, i) => (
                <li key={n.key} className={`need need-${n.tone}`}>
                  <span className="need-rank num" aria-hidden="true">
                    {i + 1}
                  </span>
                  <span className="need-body">
                    <strong>{n.title}</strong>
                    {n.why !== '' && <span className="need-why">{n.why}</span>}
                  </span>
                  <Link className="need-go" to={n.action.to}>
                    {n.action.label}
                  </Link>
                </li>
              ))}
            </ol>
          )}
        </PanelBlock>
      </Panel>

      {/* ------------------------------------------------------------------ */}
      <Panel
        title="Next jobs"
        description="Confirmed, soonest first, with how ready each one is."
        actions={
          <Link className="qlink" to="/jobs">
            See all jobs
          </Link>
        }
      >
        {view.nextJobs.length === 0 ? (
          <PanelBlock>
            <p className="muted">Nothing confirmed in these dates.</p>
          </PanelBlock>
        ) : (
          <ul className="records">
            {view.nextJobs.map((n) => (
              <li key={n.job.id}>
                {/* To the Jobs list, where the job can be tapped. No route opens
                    one job directly, so this is the honest destination. */}
                <Link className="record" to="/jobs">
                  <span className="record-row">
                    <ReadinessRing met={n.readiness.metCount} total={n.readiness.total} />
                    <span className="record-body">
                      <strong>
                        {n.job.serviceType ?? 'Job'} ·{' '}
                        {readableDate(n.job.serviceDate) ?? n.job.serviceDate ?? 'no date'}
                      </strong>
                      <span className="muted">
                        {n.job.guests === null ? 'guest count not recorded' : `${n.job.guests} guests`} ·{' '}
                        {n.readiness.metCount} of {n.readiness.total} ready
                      </span>
                      {n.blocked > 0 && (
                        <span className="unresolved">
                          {n.blocked} {n.blocked === 1 ? 'quantity' : 'quantities'} could not be worked out
                        </span>
                      )}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      {/* ------------------------------------------------------------------
          AT A GLANCE — shopping and money for these dates. "To buy" lives here
          only (it was also a fourth stat card above — said twice). Every null
          is "not known", and the blocked count is carried separately.
          ------------------------------------------------------------------ */}
      <Panel title="At a glance" description="Shopping and money for these dates.">
        <PanelRow label="To buy" hint="Lines still to buy, after what you have in stock.">
          <p className="panel-figure num">{view.shopping.outstanding}</p>
          {view.shopping.blocked > 0 && (
            <p className="unresolved">{view.shopping.blocked} could not be worked out</p>
          )}
          <p>
            {/* `/service/shopping`, not `/shopping`: the short one is a bookmark
                redirect, and arriving through it mounts Service twice. */}
            <Link className="qlink" to="/service/shopping">
              Shopping list
            </Link>
          </p>
        </PanelRow>
        <PanelRow label="Money" hint="What these dates bring in and cost.">
          <dl className="money-figures">
            <Figure
              label="Revenue"
              value={money.revenue.total === null ? null : formatMoney(money.revenue.total as Cents)}
            />
            <Figure
              label="Food cost"
              value={money.foodCost.total === null ? null : formatMoney(money.foodCost.total as Cents)}
            />
            <Figure
              label="Margin"
              value={money.margin.total === null ? null : formatMoney(money.margin.total as Cents)}
            />
          </dl>
          <p>
            <Link className="qlink" to="/money">
              Open Money
            </Link>
          </p>
        </PanelRow>
      </Panel>

      {/* Every anomaly and dietary issue in full. "Needs you" leads with the
          serious ones; nothing is dropped for being smaller. */}
      {view.anomalies.length > 0 && (
        <Panel title="Worth a look" description="Things that look unusual in these jobs.">
          <PanelBlock>
            <ul className="panel-bullets">
              {view.anomalies.map((a) => (
                <li key={`${a.jobId}-${a.reason}`}>
                  {view.jobLabels[a.jobId] !== undefined && <strong>{view.jobLabels[a.jobId]} — </strong>}
                  {a.detail}
                </li>
              ))}
            </ul>
          </PanelBlock>
        </Panel>
      )}

      {/* Rule 9: possible conflicts for review. Never a verdict, never a count
          summed across guests (Rule 16) — each issue names its own guests. */}
      {view.dietary.length > 0 && (
        <Panel
          title="Dietary — review required"
          tone="danger"
          description="Possible conflicts between a guest’s needs and a dish. Check each one yourself."
        >
          <PanelBlock>
            <ul className="panel-bullets">
              {view.dietary.map((d) => (
                <li key={d.dietaryId}>{d.detail}</li>
              ))}
            </ul>
          </PanelBlock>
        </Panel>
      )}

      <Panel title="Covers served" description="Jobs already delivered in these dates.">
        {view.history.completed === 0 ? (
          <PanelBlock>
            <p className="muted">Nothing in these dates has been delivered yet.</p>
          </PanelBlock>
        ) : (
          <PanelBlock>
            <dl className="money-figures">
              <Figure
                label="Covers served"
                value={
                  view.history.covers.totalCovers === null
                    ? null
                    : String(view.history.covers.totalCovers)
                }
              />
              <Figure label="Jobs completed" value={String(view.history.completed)} />
              {view.history.covers.withoutGuestCount > 0 && (
                <dd className="note muted">
                  {view.history.covers.withoutGuestCount} left out — no guest count recorded.
                </dd>
              )}
            </dl>
          </PanelBlock>
        )}
      </Panel>

      {/* Last, because it is housekeeping rather than service. It states when,
          and never that the backup is current — see `backupReminder`. Only once
          a backup is known: "never" is already item one of Needs you. */}
      {view.backup.state !== 'never' && (
        <Panel
          title="Backup"
          footer={
            <Link className="qlink" to="/setup/backup">
              Open backup
            </Link>
          }
        >
          <PanelBlock>
            <p className="muted">{view.backup.message}</p>
          </PanelBlock>
        </Panel>
      )}
    </Screen>
  );
}
