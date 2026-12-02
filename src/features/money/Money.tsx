/**
 * Money — revenue, food cost and margin, per job and per range.
 *
 * This screen WRITES NOTHING. Not a record, not even a tick. Everything on it is
 * derived from jobs, recipes, ingredients and the rate card on every view, so
 * there is no stored figure anywhere that can disagree with them.
 *
 * The unusual thing about it is that the null cases are the point. A catering
 * owner's most expensive mistake is a job that looks profitable because an
 * unpriced ingredient counted as free, so this screen is designed to be unhelpful
 * in exactly the right way: it refuses the number and says what is blocking it.
 *
 * NO MARGIN PERCENTAGE. Whether that means percent of price or percent of cost is
 * an open question for the owner, and the two differ a lot at catering margins.
 * The absolute figure is shown until he says which he means.
 */

import { useMemo, useState, type ReactNode } from 'react';
import { supabaseDb } from '../../data/client';
import {
  clientRateRepository,
  customerRepository,
  ingredientRepository,
  jobRepository,
  recipeRepository,
} from '../../data/repositories';
import { jobMargin, jobRevenue, rangeMoney } from '../../engine/costing';
import { buildMoneyView, UNKNOWN_FIGURE } from '../../ui/moneyView';
import { EmptyState } from '../../ui/EmptyState';
import { BEHIND, DateRangeBar } from '../../ui/DateRangeBar';
import { SectionHeading } from '../../ui/icons';
import { WeekChart } from '../../ui/WeekChart';
import { moneyWeeks } from '../../ui/moneyWeeks';
import { Stat } from '../../ui/Stat';
import { useAsync } from '../../ui/useAsync';
import { Screen } from '../../ui/Screen';
import { SourceNotice } from '../../ui/SourceNotice';
import { sourceState, type DataSource } from '../../ui/sourceState';

const addDays = (date: string, days: number): string => {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d) + days * 86_400_000).toISOString().slice(0, 10);
};

const today = (): string => new Date().toISOString().slice(0, 10);

/** The figure, or its absence said quietly — grey and normal weight, never a
 *  bold black "not known yet" shouting louder than the numbers that ARE known. */
function FigureValue({ value }: { readonly value: string }): ReactNode {
  return value === UNKNOWN_FIGURE ? (
    <dd className="is-absent">Not known yet</dd>
  ) : (
    <dd className="num">{value}</dd>
  );
}

/** A figure for a stat card, or null when it is the absence marker. */
const known = (value: string): string | null => (value === UNKNOWN_FIGURE ? null : value);

const statusLabel = (status: string): string =>
  status === 'in_prep' ? 'In prep' : status.charAt(0).toUpperCase() + status.slice(1);

export function Money(): ReactNode {
  const db = supabaseDb();

  // Looking back by default, unlike the operational screens. Money is mostly a
  // question about what has happened.
  const [from, setFrom] = useState(() => addDays(today(), -30));
  const [to, setTo] = useState(today);

  const jobs = useAsync(() => jobRepository(db).list(), []);
  const recipes = useAsync(() => recipeRepository(db).list(), []);
  const ingredients = useAsync(() => ingredientRepository(db).list(), []);
  const customers = useAsync(() => customerRepository(db).list(), []);
  const rates = useAsync(() => clientRateRepository(db).list(), []);

  const sources: readonly DataSource[] = [
    {
      what: 'your jobs',
      why: 'revenue and food cost are counted from them',
      state: jobs.state,
      reload: jobs.reload,
    },
    {
      what: 'your recipes',
      why: 'food cost is built up from their ingredients',
      state: recipes.state,
      reload: recipes.reload,
    },
    {
      what: 'your ingredients',
      why: 'the prices come from them',
      state: ingredients.state,
      reload: ingredients.reload,
    },
    {
      what: 'your customers',
      why: 'a rate is found by client group',
      state: customers.state,
      reload: customers.reload,
    },
    {
      what: 'your rate card',
      why: 'revenue is priced from it',
      state: rates.state,
      reload: rates.reload,
    },
  ];
  const loaded = sourceState(sources);
  const ready = loaded.kind === 'ready';

  const jobList = jobs.state.status === 'ready' ? jobs.state.data : [];

  const view = useMemo(() => {
    if (!ready) return null;

    const recipeList = recipes.state.status === 'ready' ? recipes.state.data : [];
    const ingredientList = ingredients.state.status === 'ready' ? ingredients.state.data : [];
    const customerList = customers.state.status === 'ready' ? customers.state.data : [];
    const rateList = rates.state.status === 'ready' ? rates.state.data : [];

    // Every job in the range, cancelled included — Rule 15 keeps them, and
    // `rangeMoney` values them apart rather than dropping them.
    const inRange = jobList
      .filter((j) => j.serviceDate !== null && j.serviceDate >= from && j.serviceDate <= to)
      .sort((a, b) => (b.serviceDate ?? '').localeCompare(a.serviceDate ?? ''));

    const customerById = new Map(customerList.map((c) => [c.id as string, c]));

    const inputs = inRange.map((job) => {
      const customer = job.customerId === null ? undefined : customerById.get(job.customerId);

      return {
        job,
        margin: jobMargin(job, customer, rateList, recipeList, ingredientList),
        revenue: jobRevenue(job, customer, rateList),
      };
    });

    const total = rangeMoney(inRange, customerList, rateList, recipeList, ingredientList);

    return {
      ...buildMoneyView(inputs, total, customerList),
      // The chart's weeks: `rangeMoney` again, per week, over the same jobs.
      weeks: moneyWeeks(inRange, from, to, customerList, rateList, recipeList, ingredientList),
    };
  }, [ready, jobList, recipes.state, ingredients.state, customers.state, rates.state, from, to]);

  if (!ready) return <SourceNotice state={loaded} title="Money" />;

  return (
    <Screen
      title="Money"
      icon="money"
      description="Revenue, food cost and margin for jobs serving in these dates."
    >

      <DateRangeBar from={from} to={to} setFrom={setFrom} setTo={setTo} presets={BEHIND} />

      {view !== null && view.rows.length === 0 ? (
        <EmptyState
          title="No jobs in these dates"
          description="Revenue, food cost and margin appear here once there are jobs with service dates in this range."
        />
      ) : null}

      {view !== null && view.rows.length > 0 && (
        <section>
          <SectionHeading icon="chart">Across these dates</SectionHeading>

          {/* The same stat cards as Today, so the two screens read alike. A
              figure that cannot be known is a dash, and its caption says how
              many jobs it leaves out. */}
          <div className="stats stats-3">
            <Stat
              icon="money"
              label="Revenue"
              value={known(view.summary.revenue)}
              caption={view.summary.revenueNote}
            />
            <Stat
              icon="cart"
              label="Food cost"
              value={known(view.summary.foodCost)}
              caption={view.summary.foodCostNote}
            />
            <Stat
              icon="chart"
              label="Margin"
              value={known(view.summary.margin)}
              caption={view.summary.marginNote}
            />
          </div>

          {/* Rule 15: cancelled jobs are kept and valued, never mixed into what
              was actually earned. */}
          {view.summary.cancelledNote !== null && (
            <p className="muted">{view.summary.cancelledNote}</p>
          )}

          {/* The open question, said out loud rather than resolved by picking one.
              A margin as a share of price and as a share of cost are different
              numbers, and only the owner can say which he runs his business on. */}
          <p className="hint">
            Margin is shown as an amount. Tell us whether you want it as a share of the price or
            of the cost.
          </p>
        </section>
      )}

      {view !== null && view.rows.length > 0 && (
        <section>
          <SectionHeading icon="chart">By week</SectionHeading>
          <WeekChart weeks={view.weeks} />
        </section>
      )}

      {view !== null && view.rows.length > 0 && <SectionHeading icon="jobs">By job</SectionHeading>}

      {view?.rows.map((row) => (
        <section key={row.jobId} className={row.isLoss ? 'money-row loss' : 'money-row'}>
          <div className="money-row-head">
            <h3>{row.heading}</h3>
            <span className={`status-pill${row.status === 'confirmed' ? ' is-confirmed' : ''}`}>
              {statusLabel(row.status)}
            </span>
          </div>

          <dl className="money-figures">
            <div>
              <dt>Revenue</dt>
              <FigureValue value={row.revenue} />
              {/* Rule 11: he can see what he overrode, not just the new figure. */}
              {row.overriddenFrom !== null && (
                <dd className="muted note">rate card said {row.overriddenFrom}</dd>
              )}
            </div>
            <div>
              <dt>Food cost</dt>
              <FigureValue value={row.foodCost} />
            </div>
            <div>
              <dt>Margin</dt>
              <FigureValue value={row.margin} />
              {row.isLoss && <dd className="unresolved note">this job loses money</dd>}
            </div>
          </dl>

          {/* Rule 8 at the surface: a blank figure always says why it is blank. */}
          {row.blockers.length > 0 && (
            <div className="blockers-block">
              <p className="blockers-title">What’s missing</p>
              <ul className="blockers">
                {row.blockers.map((b) => (
                  <li key={b.label}>
                    <span>{b.label}</span>
                    <span className="blockers-where">Fix in {b.where}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      ))}

      {view !== null && view.checkYourself.length > 0 && (
        <section className="unresolved-block">
          <h2>Check these yourself</h2>
          <p>These have no recorded quantity, so they cannot be costed. They need your eye.</p>
          <ul>
            {view.checkYourself.map((item) => (
              <li key={item.label}>{item.label}</li>
            ))}
          </ul>
        </section>
      )}
    </Screen>
  );
}
