/**
 * The invoice, as one decision: what the receipt says, what one tap will do,
 * and the tap. Everything else — every line, every price — is one level down,
 * for checking, never required.
 *
 * Design rules this follows (Impeccable, Design with Intent, Emil Kowalski):
 *   - ONE primary action, named for what it does ("Save 24 prices"), never
 *     "Confirm"; a quiet secondary to look first. Nothing competes with it.
 *   - Facts, not decoration: no card inside a card, no coloured side-stripe,
 *     no icon tiles, no numbered labels. Figures in tabular numerals.
 *   - Every default is said where he can see it and change it: what was left
 *     out and why, how new ingredients are counted.
 *   - Motion only on press (the app's 120 ms ease-out, 0.97 scale); nothing
 *     animates on its own; reduced motion is honoured globally.
 *
 * Pure display: the plan comes from scan/invoiceOneTap.ts.
 */
import type { ReactNode } from 'react';
import type { InvoiceRead } from '../../scan/invoice';
import type { OneTapPlan } from '../../scan/invoiceOneTap';
import type { OneTapResult } from '../../scan/commit';
import { trustedTotals } from '../../scan/invoice';
import { formatMoney } from '../../ui/form';
import type { Cents } from '../../engine/types';

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

const dateSaid = (iso: string | null): string | null => {
  if (iso === null) return null;
  const d = new Date(`${iso}T12:00:00`);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleDateString('en-IE', { day: 'numeric', month: 'short', year: 'numeric' });
};

export function InvoiceOneTap({
  read,
  plan,
  supplierName,
  busy,
  showingLines,
  onToggleLine,
  onSave,
  onShowLines,
}: {
  read: InvoiceRead;
  plan: OneTapPlan;
  /** The supplier as he knows it (his record's name), or as printed when new. */
  supplierName: string | null;
  busy: boolean;
  showingLines: boolean;
  /** Tick or untick a new line. */
  onToggleLine: (description: string) => void;
  onSave: () => void;
  onShowLines: () => void;
}): ReactNode {
  const total = trustedTotals(read.printedTotalsCents ?? [])[0] ?? null;
  const items = read.lines.reduce((n, l) => n + (Number.isInteger(l.quantity) ? (l.quantity as number) : 1), 0);
  const leftOut = plan.rows.filter((r) => !r.include);
  const adding = plan.toCreate.length;
  const prices = plan.pricesToSave;

  const action =
    prices > 0
      ? `Save ${plural(prices, 'price')}`
      : adding > 0
        ? `Add ${plural(adding, 'ingredient')}`
        : null;

  return (
    <section className="onetap" aria-labelledby="onetap-title">
      <h2 id="onetap-title">{supplierName ?? 'Supplier not read'}</h2>
      <p className="onetap-meta">
        {[dateSaid(read.invoiceDate) ?? 'Date not read', plural(items, 'item'), total === null ? null : formatMoney(total as Cents)]
          .filter((p) => p !== null)
          .join(' · ')}
      </p>
      <p className="onetap-ok">Every line adds up to the receipt’s total.</p>

      <ul className="onetap-will">
        {plan.supplierToAdd !== null && <li>Adds {plan.supplierToAdd} as a supplier</li>}
        {adding > 0 && <li>Adds {plural(adding, 'new ingredient')}, counted the way the receipt measures them</li>}
        {plan.codesToLearn.length > 0 && (
          <li>Remembers the shop’s product code for {plural(plan.codesToLearn.length, 'ingredient')} you have</li>
        )}
        {prices > 0 && <li>Saves {plural(prices, 'price')}</li>}
      </ul>

      {leftOut.length > 0 && (
        <div className="onetap-left">
          <p className="muted">Left out because they aren’t food. Tap one to add it anyway:</p>
          <div className="onetap-chips">
            {leftOut.map((r) => (
              <button key={r.description} type="button" className="sm" disabled={busy} onClick={() => onToggleLine(r.description)}>
                + {r.name}
              </button>
            ))}
          </div>
        </div>
      )}

      {plan.blocked.length > 0 && (
        <p className="unresolved">
          {plural(plan.blocked.length, 'line')} can’t be added as {plan.blocked.length === 1 ? 'it stands' : 'they stand'}:{' '}
          {plan.blocked.map((b) => `${b.row.name} (${b.problem.toLowerCase()})`).join('; ')}. Check every line to settle{' '}
          {plan.blocked.length === 1 ? 'it' : 'them'}.
        </p>
      )}

      {plan.stillNeedsYou.length > 0 && (
        <div className="onetap-needs">
          <p className="unresolved">Still needs you after saving:</p>
          <ul>
            {plan.stillNeedsYou.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="actions">
        {action !== null && (
          <button type="button" className="primary" disabled={busy} onClick={onSave}>
            {busy ? 'Saving…' : action}
          </button>
        )}
        <button type="button" disabled={busy} onClick={onShowLines}>
          {showingLines ? 'Hide the lines' : 'Check every line first'}
        </button>
      </div>

      {adding > 0 && (
        <p className="hint muted">
          New ingredients have no allergens recorded yet, which is not the same as having none. Check them in
          Library → Ingredients.
        </p>
      )}
    </section>
  );
}

/** What the tap did, said once. */
export function InvoiceOneTapDone({ result, onAnother }: { result: OneTapResult; onAnother: () => void }): ReactNode {
  return (
    <section className="onetap" role="status">
      <h2>
        {result.pricesSaved > 0
          ? `Saved ${plural(result.pricesSaved, 'price')}`
          : result.ingredientsAdded > 0
            ? `Added ${plural(result.ingredientsAdded, 'ingredient')}`
            : 'Nothing new to save'}
      </h2>
      <ul className="onetap-will">
        {result.supplierAdded !== null && <li>Added {result.supplierAdded} as a supplier</li>}
        {result.ingredientsAdded > 0 && result.pricesSaved > 0 && <li>Added {plural(result.ingredientsAdded, 'ingredient')}</li>}
        {result.codesLearned > 0 && <li>Remembered {plural(result.codesLearned, 'product code')}</li>}
      </ul>
      {result.ingredientsAdded > 0 && (
        <p className="unresolved">
          None of the new ingredients has allergens recorded yet. Check them in Library → Ingredients.
        </p>
      )}
      {result.stillNeedsYou.length > 0 && (
        <div className="onetap-needs">
          <p className="unresolved">Still needs you:</p>
          <ul>
            {result.stillNeedsYou.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
        </div>
      )}
      {result.error !== null && <p className="error">{result.error}</p>}
      <div className="actions">
        <button type="button" onClick={onAnother}>
          Scan another receipt
        </button>
      </div>
    </section>
  );
}
