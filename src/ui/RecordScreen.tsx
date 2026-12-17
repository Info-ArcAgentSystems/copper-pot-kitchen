/**
 * The shape every setup screen takes: a list, an empty state, and an inline form.
 *
 * One component rather than five near-identical screens. Each screen supplies
 * what is genuinely its own — the fields, how a row reads, what a blank record
 * is — and inherits everything else.
 *
 * Rule 1 is structural here: there is no path that renders seeded content. An
 * empty list renders `EmptyState` inviting the first record, and the only way a
 * row appears is if the owner saved one.
 */

import { useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { EmptyState } from './EmptyState';
import { Screen } from './Screen';
import { Panel, PanelBlock } from './Panel';
import { Sheet } from './Sheet';
import type { IconName } from './icons';
import { SwipeRow } from './SwipeRow';
import { SourceNotice } from './SourceNotice';
import { sourceState, type DataSource } from './sourceState';
import { useAsync } from './useAsync';
import type { ReferenceCount } from './form';
import { deleteEach, type BulkOutcome } from './bulkDelete';

/**
 * Opt-in: a Select mode that deletes several records with one confirmation.
 *
 * Each screen says how one record is removed and named, which records may not
 * be ticked at all (Rule 15's closed jobs), and how a refusal reads in his
 * terms. Everything else — ticking, the count, the confirm, the outcome — is
 * here once.
 */
export interface BulkDelete<T> {
  readonly remove: (item: T) => Promise<void>;
  readonly nameOf: (item: T) => string;
  /** Why a record cannot be selected, or null when it can. */
  readonly lockedReason?: (item: T) => string | null;
  readonly refusal: (cause: unknown) => string;
  /** "recipe" / "recipes", for the count and the confirmation. */
  readonly noun: readonly [one: string, many: string];
}

export interface RecordScreenProps<T> {
  readonly title: string;
  /** One line under the heading, like every other screen's. Only when this screen has its own heading. */
  readonly description?: string;
  /**
   * The clause after the dash when this read fails: "could not load your
   * suppliers — THE SHOPPING LIST IS GROUPED BY THEM, so without them it
   * arrives as one long list."
   *
   * Required, and required on purpose. It is the one thing this component
   * cannot work out for itself — `what` comes from the title, but only the
   * caller knows what the owner loses — and the whole defect being fixed here
   * was a message that said something had failed without saying what it cost.
   * A screen that cannot name its own consequence does not compile.
   */
  readonly why: string;
  /** What the owner is invited to add when there is nothing yet. */
  readonly emptyDescription: string;
  readonly addLabel: string;
  readonly load: () => Promise<T[]>;
  readonly keyOf: (item: T) => string;
  readonly renderRow: (item: T) => ReactNode;
  /** The form for a new or existing record. `null` means "new". */
  /**
   * `done` closes the sheet. A form passes what it did — "Saved", "Deleted" —
   * and the list confirms it in a toast; Cancel passes nothing and says nothing.
   */
  readonly renderForm: (item: T | null, done: (said?: string) => void) => ReactNode;
  /**
   * Anything the screen needs to say about a SECOND read of its own, placed
   * under the heading and above the list.
   *
   * Ingredients is why this exists: its on-hand column comes from a separate
   * stock read, and its notice had nowhere to go but above the heading this
   * component renders — so the owner met the explanation before the screen it
   * belonged to.
   */
  readonly notice?: ReactNode;
  /**
   * True when a SHELL above this one has already drawn the page title.
   *
   * Recipes and Ingredients are rendered inside `Library`, which renders
   * `<h1>Library</h1>` and a segmented control reading Recipes / Ingredients.
   * This component then rendered `<h1>Recipes</h1>` under both of them, so the
   * screen opened with two titles, the second one naming the tab the owner had
   * just tapped. Suppressing it here rather than at the shell because this is
   * the component that draws it, and `Screen` enforces one title per screen.
   *
   * The ADD label survives suppression as a section heading: "Add a recipe" is
   * new information — he is creating, not browsing — where "Recipes" over a
   * filled-in form is the tab name a third time.
   */
  readonly inShell?: boolean;
  /** Open the blank "Add" form on arrival — Today's "Add a job" lands here with it. */
  readonly openBlank?: boolean;
  readonly bulk?: BulkDelete<T>;
  /** Opt-in search: the text a record is matched on. */
  readonly searchText?: (item: T) => string;
  /**
   * Opt-in views as chips — Upcoming / Done for jobs. The first is the default.
   * Each may order its own rows: what is coming up reads soonest first, history
   * latest first.
   */
  readonly filters?: readonly ListFilter<T>[];
  /** The sheet's heading for an existing record — its own name, not the list's. */
  readonly sheetTitle?: (item: T) => string;
  /** The page icon beside the title. */
  readonly icon?: IconName;
}

export interface ListFilter<T> {
  readonly key: string;
  readonly label: string;
  readonly test: (item: T) => boolean;
  readonly sort?: (a: T, b: T) => number;
}

export function RecordScreen<T>({
  title,
  why,
  description,
  emptyDescription,
  addLabel,
  load,
  keyOf,
  renderRow,
  renderForm,
  notice,
  inShell = false,
  openBlank = false,
  bulk,
  searchText,
  filters,
  sheetTitle,
  icon,
}: RecordScreenProps<T>): ReactNode {
  const { state, reload } = useAsync(load, []);
  // `undefined` = not editing. `null` = adding. A value = editing that record.
  const [editing, setEditing] = useState<T | null | undefined>(openBlank ? null : undefined);

  // Select mode. Keys, so a reload cannot leave a stale record object ticked.
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [outcome, setOutcome] = useState<BulkOutcome | null>(null);
  const [query, setQuery] = useState('');
  const [filterKey, setFilterKey] = useState(filters?.[0]?.key ?? '');

  const stopSelecting = (): void => {
    setSelecting(false);
    setSelected(new Set());
    setConfirming(false);
  };

  const toggle = (key: string): void => {
    setConfirming(false);
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  // Short confirmations at the foot of the screen. Each says what happened,
  // to what, and goes on its own; nothing waits on it.
  const [toasts, setToasts] = useState<readonly { id: number; text: string }[]>([]);
  const toastId = useRef(0);
  const toast = (text: string): void => {
    toastId.current += 1;
    const id = toastId.current;
    setToasts((prev) => [...prev, { id, text }]);
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 3200);
  };

  const done = (said?: string): void => {
    if (said !== undefined) {
      const name = editing === null || editing === undefined ? null : (sheetTitle?.(editing) ?? null);
      toast(name === null ? said : `${said} — ${name}`);
    }
    setEditing(undefined);
    reload();
  };

  /*
   * EIGHT SCREENS went through the two branches this replaces: a bare
   * "Loading…", and "Could not load: Failed to fetch" with a Try again button —
   * naming neither which list failed nor what the owner loses by it, on a
   * screen that otherwise looked like an empty kitchen. That is one defect in
   * one shared place, so it is fixed once.
   *
   * `what` is the title in his words; `why` can only come from the caller.
   */
  const sources: readonly DataSource[] = [
    { what: `your ${title.toLowerCase()}`, why, state, reload },
  ];
  const loaded = sourceState(sources);

  /*
   * One read, so narrowing `state` and asking `loaded` are the same question —
   * `loaded.kind` is ready exactly when `state.status` is. The narrowing is
   * what gives us `state.data` below; `loaded` is what supplies the words.
   * The multi-read screens keep a `ready` boolean beside `loaded` because they
   * have several states to narrow; here there is nothing to fold together.
   */
  if (state.status !== 'ready')
    return <SourceNotice state={loaded} title={inShell ? undefined : title} />;

  /* What the list shows: the chosen view, then the search, in the view's order. */
  const filter = filters?.find((f) => f.key === filterKey) ?? filters?.[0];
  const words = query.trim().toLowerCase().split(/\s+/).filter((w) => w !== '');
  const visible = state.data
    .filter((item) => filter === undefined || filter.test(item))
    .filter((item) => {
      if (searchText === undefined || words.length === 0) return true;
      const text = searchText(item).toLowerCase();
      return words.every((w) => text.includes(w));
    });
  if (filter?.sort !== undefined) visible.sort(filter.sort);

  /*
   * A record opens in a SHEET over the list rather than in place of it — the
   * list keeps his place, and `done` closes the sheet and re-reads the list.
   */
  const sheet =
    editing === undefined ? null : (
      <Sheet
        title={editing === null ? addLabel : (sheetTitle?.(editing) ?? title)}
        onClose={() => setEditing(undefined)}
      >
        {renderForm(editing, done)}
      </Sheet>
    );

  return (
    <Screen title={inShell ? undefined : title} icon={icon} description={inShell ? undefined : description}>

      {/* Under the heading, above the list: a second read of the screen's own
          has somewhere to speak without arriving before its own screen. */}
      {notice}

      {state.data.length === 0 ? (
        <EmptyState
          title={`No ${title.toLowerCase()} yet`}
          description={emptyDescription}
          action={
            <button type="button" className="primary" onClick={() => setEditing(null)}>
              {addLabel}
            </button>
          }
        />
      ) : (
        <>
          {outcome !== null && <BulkResult outcome={outcome} onDismiss={() => setOutcome(null)} />}

          {/* THE screen's main action, at the top where the eye starts — the one
              blue button on the screen — with Select beside it. Selecting
              swaps this row for the delete bar IN THE SAME PLACE (Dec 2026):
              the buttons he just pressed turn into the ones he needs next,
              instead of the controls jumping to the foot of the list. The bar
              sticks to the top while he scrolls and ticks. */}
          {bulk !== undefined && selecting && (
            (() => {
              const deletable = visible.filter((i) => (bulk.lockedReason?.(i) ?? null) === null);
              const chosen = visible.filter((i) => selected.has(keyOf(i)));
              const n = chosen.length;
              const noun = n === 1 ? bulk.noun[0] : bulk.noun[1];
              const allTicked = deletable.length > 0 && deletable.every((i) => selected.has(keyOf(i)));

              const run = async (): Promise<void> => {
                setDeleting(true);
                const result = await deleteEach(chosen, bulk.remove, bulk.nameOf, bulk.refusal);
                setDeleting(false);
                // Everything went: a toast says so. Anything kept: the panel
                // stays on screen naming each one and why — a toast that faded
                // would take the reasons with it.
                if (result.kept.length === 0) {
                  const k = result.deleted.length;
                  toast(`Deleted ${k} ${k === 1 ? bulk.noun[0] : bulk.noun[1]}`);
                } else {
                  setOutcome(result);
                }
                stopSelecting();
                reload();
              };

              return (
                <div className="bulk-bar" role="region" aria-label="Delete selected">
                  {confirming ? (
                    <>
                      <p>
                        Delete {n} {noun}? This can’t be undone. Anything still in use is kept, and
                        you’ll be told which.
                      </p>
                      <div className="actions">
                        <button type="button" disabled={deleting} onClick={() => setConfirming(false)}>
                          Keep them
                        </button>
                        <button type="button" className="danger" disabled={deleting} onClick={() => void run()}>
                          {deleting ? 'Deleting…' : `Delete ${n} ${noun}`}
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      <p className="num">
                        {n === 0 ? `Tick the ${bulk.noun[1]} to delete.` : `${n} ${noun} selected`}
                      </p>
                      <div className="actions">
                        <button
                          type="button"
                          onClick={() =>
                            setSelected(allTicked ? new Set() : new Set(deletable.map(keyOf)))
                          }
                          disabled={deletable.length === 0}
                        >
                          {allTicked ? 'Clear all' : 'Select all'}
                        </button>
                        <button type="button" onClick={stopSelecting}>
                          Cancel
                        </button>
                        <button
                          type="button"
                          className="danger"
                          disabled={n === 0}
                          onClick={() => setConfirming(true)}
                        >
                          Delete {n === 0 ? '' : `${n} `}
                          {noun}
                        </button>
                      </div>
                    </>
                  )}
                </div>
              );
            })()
          )}
          <Panel
            title={`Your ${title.toLowerCase()}`}
            description={`${state.data.length} in total${
              visible.length !== state.data.length ? `, ${visible.length} shown` : ''
            }.`}
            actions={
              selecting ? undefined : (
                <>

              {bulk !== undefined && (
                <button
                  type="button"
                  className="ghost"
                  onClick={() => {
                    setOutcome(null);
                    setSelecting(true);
                  }}
                >
                  Select to delete
                </button>
              )}
              <button type="button" className="primary" onClick={() => setEditing(null)}>
                {addLabel}
              </button>

                </>
              )
            }
          >
          {(searchText !== undefined || filters !== undefined) && (
            <PanelBlock>
            <div className="list-tools">
              {searchText !== undefined && (
                <input
                  type="search"
                  className="list-search"
                  placeholder={`Search ${title.toLowerCase()}`}
                  aria-label={`Search ${title.toLowerCase()}`}
                  value={query}
                  // Read without DOM types: this file is also compiled by the
                  // test build, which has none.
                  onChange={(e) => setQuery((e.currentTarget as unknown as { value: string }).value)}
                />
              )}
              {filters !== undefined && (
                <div className="chips filter-chips" role="group" aria-label={`Show ${title.toLowerCase()}`}>
                  {filters.map((f) => (
                    <button
                      key={f.key}
                      type="button"
                      className="chip"
                      aria-pressed={f.key === filterKey}
                      onClick={() => {
                        setFilterKey(f.key);
                        setSelected(new Set());
                      }}
                    >
                      {f.label}
                      <span className="chip-count num">{state.data.filter(f.test).length}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            </PanelBlock>
          )}

          {visible.length === 0 && (
            <PanelBlock>
            <p className="muted">
              {query.trim() !== ''
                ? `No ${title.toLowerCase()} match “${query.trim()}”.`
                : `No ${title.toLowerCase()} here.`}
            </p>
            </PanelBlock>
          )}

          <ul className="records">
            {visible.map((item, index) => {
              const key = keyOf(item);
              // Rows arrive 30 ms apart, the first dozen only — a list that
              // settles in, not one that keeps the eye waiting.
              const enter = { '--i': Math.min(index, 12) } as CSSProperties;
              if (bulk === undefined) {
                return (
                  <li key={key} style={enter}>
                    <button type="button" className="record" onClick={() => setEditing(item)}>
                      {renderRow(item)}
                    </button>
                  </li>
                );
              }

              if (!selecting) {
                const lockedReason = bulk.lockedReason?.(item) ?? null;
                return (
                  <li key={key} style={enter}>
                    <SwipeRow
                      locked={lockedReason}
                      onOpen={() => setEditing(item)}
                      onSelect={() => {
                        if (lockedReason !== null) return;
                        setOutcome(null);
                        setSelecting(true);
                        setSelected(new Set([key]));
                      }}
                      onDelete={() => {
                        // The same confirmation as the bar — never a delete on
                        // the swipe alone.
                        setOutcome(null);
                        setSelecting(true);
                        setSelected(new Set([key]));
                        setConfirming(true);
                      }}
                    >
                      {renderRow(item)}
                    </SwipeRow>
                  </li>
                );
              }

              const locked = bulk.lockedReason?.(item) ?? null;
              return (
                <li key={key} style={enter}>
                  <label className={`record record-select check${locked === null ? '' : ' is-locked'}`}>
                    <input
                      type="checkbox"
                      checked={selected.has(key)}
                      disabled={locked !== null || deleting}
                      onChange={() => toggle(key)}
                    />
                    <span className="record-select-body">
                      {renderRow(item)}
                      {locked !== null && <span className="muted">Can’t be deleted: {locked}</span>}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
          </Panel>

        </>
      )}

      {sheet}

      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <p key={t.id} className="toast">
            {t.text}
          </p>
        ))}
      </div>
    </Screen>
  );
}

/**
 * What a bulk delete did — every record kept is named, with why.
 *
 * Grouped by reason, so "four recipes are in use" is said once with the four
 * names under it, not four times. A neutral card, not the amber block: amber is
 * for data the app cannot vouch for (Rule 8). A delete it refused is plain
 * information, and the records are exactly as they were.
 */
/** "still in use — remove it first" → "Still in use. Remove it first." */
const sentences = (reason: string): string =>
  reason
    .split(' — ')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('. ')
    .concat('.');

function BulkResult({
  outcome,
  onDismiss,
}: {
  outcome: BulkOutcome;
  onDismiss: () => void;
}): ReactNode {
  const groups = new Map<string, string[]>();
  for (const k of outcome.kept) groups.set(k.reason, [...(groups.get(k.reason) ?? []), k.name]);

  const done = outcome.deleted.length;
  const kept = outcome.kept.length;
  const headline =
    done === 0 ? 'Nothing was deleted' : kept === 0 ? `Deleted ${done}` : `Deleted ${done}, kept ${kept}`;

  return (
    <section className="bulk-result" aria-live="polite">
      <div className="bulk-result-head">
        <p className="bulk-result-title">{headline}</p>
        <button type="button" className="sm" onClick={onDismiss}>
          Done
        </button>
      </div>

      {done > 0 && <p className="muted">{outcome.deleted.join(', ')}</p>}

      {[...groups].map(([reason, names]) => (
        <div key={reason} className="bulk-result-group">
          <p>
            <strong>{names.length} kept.</strong> {sentences(reason)}
          </p>
          <ul className="name-chips">
            {names.map((n, i) => (
              <li key={`${i}-${n}`}>{n}</li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

/**
 * Save, cancel, and delete behind a confirmation that names its consequence.
 *
 * The confirmation is not a generic "are you sure". Deleting a customer is
 * `on delete set null`, so jobs keep existing and quietly lose their client
 * group — which under Rule 11 makes them unpriceable. `deleteWarning` turns the
 * reference counts into that sentence.
 */
export function RecordForm({
  onSave,
  onCancel,
  onDelete,
  deleteWarningText,
  saving,
  error,
  children,
}: {
  onSave: () => void;
  onCancel: () => void;
  onDelete?: () => void;
  deleteWarningText?: string;
  saving: boolean;
  error: string | null;
  children: ReactNode;
}): ReactNode {
  const [confirming, setConfirming] = useState(false);

  return (
    <form
      className="record-form"
      onSubmit={(e) => {
        e.preventDefault();
        onSave();
      }}
    >
      <Panel
        title="Details"
        footer={
          // Cancel first, Save last — so the primary is rightmost under the thumb
          // AND the focus order matches what the eye sees.
          <>
            <button type="button" onClick={onCancel} disabled={saving}>
              Cancel
            </button>
            <button type="submit" className="primary" disabled={saving}>
              {saving ? 'Saving…' : 'Save'}
            </button>
          </>
        }
      >
        <PanelBlock>
          <div className="panel-fields">{children}</div>
        </PanelBlock>
        {error !== null && (
          <PanelBlock>
            <p className="error" role="alert">
              {error}
            </p>
          </PanelBlock>
        )}
      </Panel>

      {onDelete !== undefined && (
        <Panel
          title="Delete"
          tone="danger"
          description={confirming ? undefined : 'Removes it for good. Anything that still uses it is named first.'}
          footer={
            confirming ? (
              <>
                <button type="button" onClick={() => setConfirming(false)}>
                  Keep it
                </button>
                <button type="button" className="danger" onClick={onDelete} disabled={saving}>
                  Yes, delete
                </button>
              </>
            ) : (
              <button type="button" onClick={() => setConfirming(true)}>
                Delete
              </button>
            )
          }
        >
          {confirming && (
            <PanelBlock>
              <p role="alert">{deleteWarningText ?? 'Delete this record?'}</p>
            </PanelBlock>
          )}
        </Panel>
      )}
    </form>
  );
}

export type { ReferenceCount };
