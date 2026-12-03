/**
 * Ask Sous.
 *
 * The model picks a tool. The ENGINE runs here, in the browser, after the model
 * has finished, and the existing formatters render the result — so an Ask Sous
 * answer and the equivalent screen cannot disagree, because they are the same
 * call through the same code.
 *
 * The model never sees a computed number, which is why Rule 2 needs no vigilance
 * on this screen: there is no path by which a figure it produced could arrive
 * here.
 *
 * A proposal renders the impact the propose tool ALREADY computed, rather than
 * going through `ImpactPreview` as first planned: that component re-runs
 * `changeImpact` from raw inputs, and running it twice for one proposal would be
 * a second computation of the thing the owner is being asked to approve. Same
 * engine output, rendered once (Rule 7).
 */

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { supabaseDb } from '../../data/client';
import {
  clientRateRepository,
  customerRepository,
  ingredientRepository,
  jobRepository,
  recipeRepository,
  serviceTemplateRepository,
  stockRepository,
} from '../../data/repositories';
import { askSous, buildContext } from '../../sous/askSous';
import { renderAnswer } from '../../ui/sousAnswer';
import { turnsOf } from '../../ui/transcript';
import { useSousStore } from './SousContext';
import { commitProposal } from '../../sous/commit';
import { runIntent, type Proposal, type SousData } from '../../sous/tools';
import { Field } from '../../ui/Field';
import { useAsync } from '../../ui/useAsync';
import { Screen } from '../../ui/Screen';
import { SourceNotice } from '../../ui/SourceNotice';
import { sourceState, type DataSource } from '../../ui/sourceState';
import { gapText } from '../../ui/impactSummary';
import { supabaseClient } from '../../data/client';

const today = (): string => new Date().toISOString().slice(0, 10);

const addDays = (date: string, days: number): string => {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d) + days * 86_400_000).toISOString().slice(0, 10);
};

/** Questions that map onto Sous's real tools — shopping, prep, money, problems. */
const SUGGESTIONS = [
  'What do I need to buy this week?',
  'What is still to prep this week?',
  'How much will I make this week?',
  'Which jobs have problems?',
] as const;

export function AskSous({
  inPanel = false,
  onSaved,
}: {
  /** Opened from the floating bubble: the panel carries the title, not a Screen. */
  readonly inPanel?: boolean;
  /** A confirmed change was saved — the page under the panel must re-read. */
  readonly onSaved?: () => void;
} = {}): ReactNode {
  const db = supabaseDb();

  const jobs = useAsync(() => jobRepository(db).list(), []);
  const recipes = useAsync(() => recipeRepository(db).list(), []);
  const ingredients = useAsync(() => ingredientRepository(db).list(), []);
  const customers = useAsync(() => customerRepository(db).list(), []);
  const rates = useAsync(() => clientRateRepository(db).list(), []);
  const stock = useAsync(() => stockRepository(db).list(), []);
  const templates = useAsync(() => serviceTemplateRepository(db).list(), []);

  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  /** The question in flight, shown in the log at once so it never vanishes while Sous works. */
  const [pending, setPending] = useState<string | null>(null);
  const inFlight = useRef<AbortController | null>(null);
  const logEnd = useRef<HTMLDivElement>(null);
  const [committing, setCommitting] = useState(false);
  const [outcome, setOutcome] = useState<string | null>(null);

  /**
   * The conversation, held above the router so it survives leaving this tab.
   * In memory only — a reload is a clean slate.
   */
  const { transcript, add } = useSousStore();
  const exchanges = transcript.exchanges;

  /**
   * THE LIVE PROPOSAL, AND WHY IT IS NOT IN THE TRANSCRIPT.
   *
   * A `Proposal` carries a diff and a job-as-it-would-be-saved, both worked out
   * from one snapshot of the data. Keeping it here means it dies when this screen
   * unmounts — so it cannot outlive its snapshot, be confirmed after the owner
   * changed a guest count on another screen, and write a job built from figures
   * nobody re-checked.
   *
   * The transcript keeps a record that a proposal happened. It keeps nothing that
   * `commitProposal` would accept, which is why the refusal is structural rather
   * than a check somebody has to remember (see `ui/transcript.ts`).
   */
  const [live, setLive] = useState<{ at: number; proposal: Proposal } | null>(null);

  /**
   * What goes BACK to the model: questions and the tools they used, never the
   * answers. See `Turn` in intent.ts — that omission is the whole design.
   */
  const turns = turnsOf(transcript);

  /*
   * EVERY READ SOUS ANSWERS FROM. The model computes nothing (Rule 2) — it
   * returns an intent and the engine runs here, over these — so a read that
   * failed is not a degraded answer, it is no answer. The Ask button used to go
   * quietly dead; `SourceNotice` sits above the composer now and says which
   * read failed and why it matters.
   */
  const sources: readonly DataSource[] = [
    {
      what: 'your jobs',
      why: 'Sous answers from them, not from the model',
      state: jobs.state,
      reload: jobs.reload,
    },
    {
      what: 'your recipes',
      why: 'quantities are scaled from them',
      state: recipes.state,
      reload: recipes.reload,
    },
    {
      what: 'your ingredients',
      why: 'prices and pack sizes come from them',
      state: ingredients.state,
      reload: ingredients.reload,
    },
    {
      what: 'your customers',
      why: 'a question about a customer is matched to them',
      state: customers.state,
      reload: customers.reload,
    },
    {
      what: 'your rate card',
      why: 'any money answer is priced from it',
      state: rates.state,
      reload: rates.reload,
    },
    {
      what: 'what you have in stock',
      why: 'it comes off anything you need to buy',
      state: stock.state,
      reload: stock.reload,
    },
    {
      what: 'your service templates',
      why: 'packing answers are built from them',
      state: templates.state,
      reload: templates.reload,
    },
  ];
  const loaded = sourceState(sources);
  const ready = loaded.kind === 'ready';

  const data: SousData | null = useMemo(() => {
    if (!ready) return null;

    return {
      jobs: jobs.state.status === 'ready' ? jobs.state.data : [],
      recipes: recipes.state.status === 'ready' ? recipes.state.data : [],
      ingredients: ingredients.state.status === 'ready' ? ingredients.state.data : [],
      customers: customers.state.status === 'ready' ? customers.state.data : [],
      rates: rates.state.status === 'ready' ? rates.state.data : [],
      stock: stock.state.status === 'ready' ? stock.state.data : [],
      templates: templates.state.status === 'ready' ? templates.state.data : [],
      // The screen owns the clock. A question with no dates gets the next week,
      // and the answer states which window it covered rather than implying "ever".
      today: today(),
      horizon: addDays(today(), 7),
    };
  }, [ready, jobs.state, recipes.state, ingredients.state, customers.state, rates.state, stock.state, templates.state]);

  /*
   * STOP. Cancels the request to the model; nothing has been worked out yet at
   * that point, because the engine only runs after the model has chosen a tool.
   * The question goes back in the box, so asking again is one tap.
   */
  const stop = (): void => {
    inFlight.current?.abort();
  };

  const ask = async (text?: string): Promise<void> => {
    const asked = (text ?? question).trim();
    if (data === null || asked === '' || asking) return;

    const controller = new AbortController();
    inFlight.current = controller;
    setAsking(true);
    setPending(asked);
    setOutcome(null);
    setQuestion('');

    try {
      const session = await supabaseClient().auth.getSession();
      const token = session.data.session?.access_token ?? '';
      const base = import.meta.env.VITE_SUPABASE_URL ?? '';

      const reply = await askSous(
        asked,
        // Identifiers and labels only. No derived figure crosses this line.
        buildContext(
          data.jobs,
          data.recipes,
          data.ingredients,
          data.customers,
          today(),
        ),
        { url: `${base}/functions/v1/ask-sous`, token, signal: controller.signal },
        // Prior turns, so "what about Sunday?" resolves. It works by RE-ROUTING —
        // the model picks the same tool with new dates — not by remembering an
        // answer it was never shown.
        turns,
      );

      // Stopped: say so, put the question back, and add nothing to the log.
      if (controller.signal.aborted) {
        setQuestion(asked);
        setOutcome('Stopped. Nothing was looked up — ask again when you are ready.');
        return;
      }

      if (reply.kind === 'unresolved') {
        add({ question: asked, preamble: null, answer: null, refusal: reply.reason, proposal: null, tool: null });
        return;
      }

      // The engine runs HERE, after the model is done. This ordering is what makes
      // the preamble safe: the model wrote its line before any of this existed.
      const ran = runIntent(data, reply.intent);
      if (ran === null) {
        add({
          question: asked,
          preamble: null,
          answer: null,
          refusal: 'Sous asked for something that does not exist here.',
          proposal: null,
          tool: null,
        });
        return;
      }

      // Only the CHANGES are persisted — the owner's own request, which reads
      // correctly however old it gets. The diff is derived from data that may
      // move, so it stays with the live proposal below and goes when this screen
      // does.
      const proposed = ran.kind === 'proposal' ? ran.value : null;

      add({
        question: asked,
        preamble: reply.preamble,
        answer: renderAnswer(ran, data),
        refusal: null,
        proposal: proposed === null ? null : { jobId: proposed.jobId, changes: proposed.changes },
        tool: {
          question: asked,
          tool: reply.intent.tool,
          args: reply.intent.args as unknown as Record<string, unknown>,
        },
      });

      // One live proposal at a time: a new ask replaces the last, so an earlier
      // one can never still be sitting there confirmable.
      setLive(proposed === null ? null : { at: exchanges.length, proposal: proposed });
    } finally {
      setAsking(false);
      setPending(null);
      inFlight.current = null;
    }
  };

  // The newest turn — or the question in flight — is kept in view, so an answer
  // never lands below the fold of the panel where he cannot see it arrive.
  useEffect(() => {
    logEnd.current?.scrollIntoView({ block: 'nearest' });
  }, [exchanges.length, pending]);

  const confirm = async (proposal: Proposal): Promise<void> => {
    setCommitting(true);
    setOutcome(null);

    // The ONLY call to commitProposal in the app, fired by this tap (Rule 7).
    const done = await commitProposal(db, proposal);

    setOutcome(done.ok ? 'Saved, and the change is in the job history.' : done.error);
    if (done.ok) {
      // The proposal is spent. The transcript keeps the record of it; what goes
      // is the only thing that was committable.
      setLive(null);
      jobs.reload();
      onSaved?.();
    }
    setCommitting(false);
  };

  const body = (
    <>

      {exchanges.length === 0 && pending === null && (
        <>
          <p className="muted">
            Sous can look at shopping, prep, packing, money and job readiness, and can propose a
            change to a job for you to confirm. Every figure comes from your own data.
          </p>
          {/* One tap asks. Each maps to a tool Sous really has — none of them
              promises something it cannot answer. */}
          <div className="sous-suggest" role="group" aria-label="Try asking">
            {SUGGESTIONS.map((s) => (
              <button key={s} type="button" disabled={!ready} onClick={() => void ask(s)}>
                {s}
              </button>
            ))}
          </div>
        </>
      )}

      {/* The conversation. Oldest first, newest nearest the composer. */}
      <div className="chat-log">
        {exchanges.map((exchange, i) => (
          <section key={`${i}-${exchange.question}`} className="chat-turn">
            <p className="chat-asked">{exchange.question}</p>

            <div className="chat-said">
              {/* The model's own words — written BEFORE the engine ran, and
                  rejected by validation if they contained a digit. Conversational
                  glue only: every figure below comes from the engine. */}
              {exchange.preamble !== null && <p className="muted">{exchange.preamble}</p>}

              {/* A refusal is shown as itself, not as a failure. Asking again is
                  cheap; acting on the wrong job is not. */}
              {exchange.refusal !== null && (
                <>
                  <p className="warn">{exchange.refusal}</p>
                  <button
                    type="button"
                    className="chat-retry"
                    disabled={asking}
                    onClick={() => setQuestion(exchange.question)}
                  >
                    Ask this again
                  </button>
                </>
              )}

              {exchange.answer !== null && (
                <>
                  <p className="sous-lead">{exchange.answer.lead}</p>

                  {exchange.answer.figures !== undefined && (
                    <dl className="sous-figures num">
                      {exchange.answer.figures.map((f) => (
                        <div key={f.label}>
                          <dt>{f.label}</dt>
                          <dd>{f.value}</dd>
                        </div>
                      ))}
                    </dl>
                  )}

                  {exchange.answer.detail.length > 0 && (
                    <ul className="sous-detail num">
                      {exchange.answer.detail.map((d) => (
                        <li key={d}>{d}</li>
                      ))}
                    </ul>
                  )}

                  {exchange.answer.flags.length > 0 && (
                    <ul className="unresolved-block sous-flags">
                      {exchange.answer.flags.map((flagText) => (
                        <li key={flagText}>{flagText}</li>
                      ))}
                    </ul>
                  )}
                </>
              )}

              {/* Rule 7: a proposal is a suggestion until he taps confirm — and
                  ONLY the one from the current ask can still be confirmed. An
                  earlier one shows what was asked for and offers to ask again,
                  because its figures were worked out from data that may have
                  moved since. */}
              {exchange.proposal !== null &&
                (live !== null && live.at === i ? (
                  <ProposalView
                    proposal={live.proposal}
                    onConfirm={confirm}
                    committing={committing}
                  />
                ) : (
                  <div className="chat-spent">
                    <ul>
                      {Object.entries(exchange.proposal.changes).map(([field, value]) => (
                        <li key={field}>
                          {field}: <strong>{String(value)}</strong>
                        </li>
                      ))}
                    </ul>
                    <p className="muted">
                      Sous proposed this earlier. Ask again to act on it — the figures will be
                      worked out fresh.
                    </p>
                    <button type="button" onClick={() => setQuestion(exchange.question)}>
                      Ask this again
                    </button>
                  </div>
                ))}
            </div>
          </section>
        ))}

        {/* The question in flight, with a sign of life within a frame and a
            way out. No made-up progress: Sous is choosing what to look up. */}
        {pending !== null && (
          <section className="chat-turn is-pending" aria-live="polite">
            <p className="chat-asked">{pending}</p>
            <div className="chat-said">
              <span className="chat-thinking" role="status" aria-label="Sous is thinking">
                <i />
                <i />
                <i />
              </span>
              <button type="button" className="chat-stop" onClick={stop}>
                Stop
              </button>
            </div>
          </section>
        )}
        <div ref={logEnd} aria-hidden="true" />
      </div>

      {outcome !== null && <p className="muted">{outcome}</p>}

      {/* ⌘/Ctrl + Enter asks, from anywhere in the box; plain Enter is a new line. */}
      <div
        className="chat-composer"
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            void ask();
          }
        }}
      >
        {/* Above the composer rather than replacing the screen: the transcript
            is still worth reading when a read has failed. */}
        <SourceNotice state={loaded} />

        <Field
          label="What do you want to know?"
          value={question}
          onChange={setQuestion}
          multiline
        />
        <button
          type="button"
          className="primary"
          disabled={asking || !ready || question.trim() === ''}
          onClick={() => void ask()}
        >
          {asking ? 'Asking…' : 'Ask'}
        </button>
        <p className="hint muted">⌘/Ctrl + Enter asks.</p>
      </div>
    </>
  );

  if (inPanel) return <div className="sous-panel">{body}</div>;

  return (
    <Screen
      title="Ask Sous"
      icon="chat"
      description="Ask about shopping, prep, packing, money or whether a job is ready."
    >
      {body}
    </Screen>
  );
}

function ProposalView({
  proposal,
  onConfirm,
  committing,
}: {
  proposal: Proposal;
  onConfirm: (p: Proposal) => Promise<void>;
  committing: boolean;
}): ReactNode {
  return (
    <>
      <ul>
        {Object.entries(proposal.changes).map(([field, value]) => (
          <li key={field}>
            {field}: <strong>{String(value)}</strong>
          </li>
        ))}
      </ul>

      {/* The diff the owner is approving. Straight from changeImpact — the same
          before/after the Jobs screen shows for the same change. */}
      <ul className="records">
        {proposal.impact.ingredients
          .filter((i) => i.required.delta !== 0)
          .map((i) => (
            <li key={i.ingredientId}>
              {i.name}: {i.required.before} → <strong>{i.required.after}</strong> {i.unit}
            </li>
          ))}
      </ul>

      {proposal.impact.gapsIntroduced.length > 0 && (
        <div className="unresolved-block">
          <p className="unresolved">This change leaves something unresolved</p>
          <ul>
            {proposal.impact.gapsIntroduced.map((g) => (
              <li key={g}>{gapText(g)}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="actions">
        <button
          type="button"
          className="primary"
          disabled={committing}
          onClick={() => void onConfirm(proposal)}
        >
          {committing ? 'Saving…' : 'Confirm and save'}
        </button>
      </div>

      <p className="hint muted">
        Nothing is saved until you tap confirm. Sous cannot save this itself.
      </p>
    </>
  );
}
