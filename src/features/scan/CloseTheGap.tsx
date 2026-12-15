/**
 * A receipt reading that didn't add up, on screen for him to fix against the
 * paper. See `scan/invoiceGap.ts` for why, and for what never loosens: the
 * reading goes on only when its lines sum EXACTLY to a printed total.
 */
import { useState, type ReactNode } from 'react';
import type { InvoiceRead } from '../../scan/invoice';
import { gapOf, lookTwice, withLine, withLinePrice, withTotal, withoutLine } from '../../scan/invoiceGap';
import { formatMoney, moneyValue, parseMoney } from '../../ui/form';
import type { Cents } from '../../engine/types';
import { Field } from '../../ui/Field';

export function CloseTheGap({
  read,
  onDone,
  onCancel,
}: {
  read: InvoiceRead;
  /** The corrected reading — only ever called when it adds up. */
  onDone: (read: InvoiceRead) => void;
  onCancel: () => void;
}): ReactNode {
  const [draft, setDraft] = useState<InvoiceRead>(read);
  /** What he has typed per line, so a half-typed figure isn't lost on re-render. */
  const [typed, setTyped] = useState<ReadonlyMap<number, string>>(new Map());
  const [changed, setChanged] = useState<ReadonlySet<number>>(new Set());
  const [newName, setNewName] = useState('');
  /** The total as he reads it off the paper; blank until he types. */
  const [totalTyped, setTotalTyped] = useState('');
  /** Every line, unfolded. Folded by default: the total first, then only suspects. */
  const [allLines, setAllLines] = useState(false);
  const [newPrice, setNewPrice] = useState('');

  const gap = gapOf(draft);
  /** What the scanner read, before he typed anything: the label quotes this, never his own figure. */
  const readTotals = [...new Set(gapOf(read).totalsCents)];
  const flagged = lookTwice(draft);
  const money = (c: number): string => formatMoney(c as Cents);

  const setPrice = (at: number, text: string): void => {
    setTyped((m) => new Map(m).set(at, text));
    const { cents, error } = parseMoney(text);
    if (error !== null) return;
    setDraft((d) => withLinePrice(d, at, cents));
    setChanged((s) => new Set(s).add(at));
  };

  const remove = (at: number): void => {
    setDraft((d) => withoutLine(d, at));
    // Indexes after the removed line shift up by one.
    const shift = <T,>(m: ReadonlyMap<number, T>): Map<number, T> =>
      new Map([...m].filter(([i]) => i !== at).map(([i, v]) => [i > at ? i - 1 : i, v]));
    setTyped((m) => shift(m));
    setChanged((s) => new Set([...s].filter((i) => i !== at).map((i) => (i > at ? i - 1 : i))));
  };

  const added = parseMoney(newPrice);

  return (
    <section className="needs-fixing">
      <h2>{gap.addsUp ? 'This reading adds up now' : 'This reading doesn’t add up yet'}</h2>
      <p>
        {gap.sumCents === null
          ? `${gap.unpriced} line${gap.unpriced === 1 ? ' has' : 's have'} no price. `
          : `The lines add up to ${money(gap.sumCents)}; the receipt says ${[...new Set(gap.totalsCents)]
              .map(money)
              .join(' / ')}. `}
        {gap.shortByCents !== null && gap.shortByCents !== 0 && (
          <strong>
            {gap.shortByCents > 0
              ? `${money(gap.shortByCents)} short.`
              : `${money(-gap.shortByCents)} over.`}
          </strong>
        )}{' '}
        {!gap.addsUp &&
          'Check the lines against the receipt in your hand and fix the wrong one. Nothing is used until they add up exactly.'}
      </p>
      {/* The total first: one glance at the paper, before any line. */}
      <div className="gap-add">
        <Field
          label={`The receipt’s total. It was read as ${readTotals.map(money).join(' / ')}. Is that what the receipt says?`}
          required
          autoComplete="off"
          inputMode="decimal"
          numeric
          value={totalTyped}
          onChange={(v) => {
            setTotalTyped(v);
            const { cents, error } = parseMoney(v);
            if (error === null && cents !== null) setDraft((d) => withTotal(d, cents as number));
          }}
          hint="If the total was misread, type it as printed. The lines must then add up to it exactly."
        />
      </div>
      {!gap.addsUp && flagged.size > 0 && (
        <p className="muted">
          Marked “check”: the same item read at two different prices. One of them is often the
          misread line.
        </p>
      )}

      {!gap.addsUp && !allLines && flagged.size === 0 && (
        <p className="muted">
          No line stands out. If the total above is right, one line was misread. Check them against the
          receipt.
        </p>
      )}

      <ol className="gap-lines">
        {draft.lines.map((line, at) => (allLines || flagged.has(at) || changed.has(at)) && (
          <li key={`${at}-${line.description}`} className={flagged.has(at) ? 'gap-line gap-check' : 'gap-line'}>
            <span className="gap-desc">
              {line.description}
              {flagged.has(at) && <strong className="gap-flag"> check</strong>}
              {changed.has(at) && <span className="muted"> · changed by you</span>}
            </span>
            <input
              className="gap-price"
              inputMode="decimal"
              aria-label={`Price of ${line.description}`}
              value={typed.get(at) ?? moneyValue(line.lineTotalCents as Cents | null)}
              onChange={(e) => setPrice(at, e.target.value)}
            />
            <button type="button" className="sm" onClick={() => remove(at)} aria-label={`Not on the receipt: ${line.description}`}>
              Not on receipt
            </button>
          </li>
        ))}
      </ol>

      <button type="button" className="sm" onClick={() => setAllLines((v) => !v)}>
        {allLines ? 'Show only the lines to check' : `Show all ${draft.lines.length} lines`}
      </button>

      {!gap.addsUp && <details className="gap-add">
        <summary>A line is on the receipt but missing here</summary>
        <Field label="A line it missed" autoComplete="off" value={newName} onChange={setNewName} />
        <Field label="Its price" autoComplete="off" value={newPrice} onChange={setNewPrice} />
        <button
          type="button"
          className="sm"
          disabled={newName.trim() === '' || added.cents === null || added.error !== null}
          onClick={() => {
            if (added.cents === null) return;
            setDraft((d) => withLine(d, newName, added.cents as number));
            setNewName('');
            setNewPrice('');
          }}
        >
          Add line
        </button>
      </details>}

      {gap.addsUp ? (
        <p className="gap-ok" role="status">It adds up to the receipt’s total now.</p>
      ) : (
        gap.reason !== null && gap.sumCents !== null && gap.shortByCents === 0 && <p className="error">{gap.reason}</p>
      )}

      <div className="actions">
        <button type="button" className="primary" disabled={!gap.addsUp} onClick={() => onDone(draft)}>
          Use this reading
        </button>
        <button type="button" onClick={onCancel}>
          Discard
        </button>
      </div>
    </section>
  );
}
