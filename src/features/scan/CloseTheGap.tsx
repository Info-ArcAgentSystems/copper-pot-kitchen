/**
 * A receipt reading that didn't add up, on screen for him to fix against the
 * paper. See `scan/invoiceGap.ts` for why, and for what never loosens: the
 * reading goes on only when its lines sum EXACTLY to a printed total.
 *
 * Laid out as one sum he can check at arm's length: what the lines add up to,
 * the total as it was read (his to correct), and how far apart they are, in
 * words — "€0.50 short". Below it every line, editable where it sits, with the
 * likely misreads highlighted. The button that uses the reading is disabled
 * until it adds up, and the status beside it always says why.
 */
import { useState, type ReactNode } from 'react';
import type { InvoiceRead } from '../../scan/invoice';
import { gapOf, lookTwice, withLine, withLinePrice, withTotal, withoutLine } from '../../scan/invoiceGap';
import { formatMoney, parseMoney } from '../../ui/form';
import type { Cents } from '../../engine/types';
import { Field } from '../../ui/Field';

/** A figure as he would type it: 136.39, never 136.4. */
const typedCents = (c: number | null | undefined): string =>
  c === null || c === undefined ? '' : (c / 100).toFixed(2);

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
  const readTotals = [...new Set(gapOf(read).totalsCents)];

  const [draft, setDraft] = useState<InvoiceRead>(read);
  /** What he has typed per line, so a half-typed figure isn't lost on re-render. */
  const [typed, setTyped] = useState<ReadonlyMap<number, string>>(new Map());
  const [changed, setChanged] = useState<ReadonlySet<number>>(new Set());
  const [newName, setNewName] = useState('');
  const [newPrice, setNewPrice] = useState('');
  /**
   * The total, filled with what was read when ONE total was read, so the usual
   * case is a glance at the paper, not typing. Two different totals read means
   * the scanner wasn't sure, so it starts blank and he types the printed one.
   */
  const [totalTyped, setTotalTyped] = useState(readTotals.length === 1 ? typedCents(readTotals[0]) : '');

  const gap = gapOf(draft);
  const flagged = lookTwice(draft);
  /** Line positions in the order shown: flagged lines first, each group in receipt order. */
  const order = [
    ...draft.lines.map((_, i) => i).filter((i) => flagged.has(i)),
    ...draft.lines.map((_, i) => i).filter((i) => !flagged.has(i)),
  ];
  const money = (c: number): string => formatMoney(c as Cents);
  const totalParsed = parseMoney(totalTyped);
  const totalOk = totalParsed.error === null && totalParsed.cents !== null;
  const canUse = gap.addsUp && totalOk;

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

  /** One status, in words, always saying what stands between him and the button. */
  const status: { readonly head: string; readonly why: string } = !totalOk
    ? { head: 'Type the total', why: 'The big figure at the bottom of the receipt, as printed.' }
    : gap.sumCents === null
      ? {
          head: `${gap.unpriced} line${gap.unpriced === 1 ? ' has' : 's have'} no price`,
          why: 'Type the price printed beside it.',
        }
      : canUse
        ? { head: 'Adds up', why: 'Every line matches the receipt’s total.' }
        : gap.shortByCents !== null && gap.shortByCents !== 0
          ? {
              head: gap.shortByCents > 0 ? `${money(gap.shortByCents)} short` : `${money(-gap.shortByCents)} over`,
              why:
                flagged.size > 0
                  ? 'Check the highlighted lines against the paper receipt.'
                  : `No line stands out. If the receipt’s total is ${money(gap.sumCents)}, type that: the lines already add up to it.`,
            }
          : { head: 'Not matching yet', why: gap.reason ?? 'Check the lines against the paper receipt.' };

  return (
    <section className="gap" aria-labelledby="gap-title">
      <h2 id="gap-title">{canUse ? 'This reading adds up now' : 'This reading doesn’t add up yet'}</h2>
      <p className="muted">Nothing from this receipt is used until its lines add up to its total exactly.</p>

      <div className="gap-tally">
        <div className="gap-tally-cell">
          <p className="gap-tally-label">Lines read</p>
          <p className="gap-tally-figure num">{gap.sumCents === null ? 'Not known' : money(gap.sumCents)}</p>
          <p className="muted num">
            {draft.lines.length} line{draft.lines.length === 1 ? '' : 's'}
          </p>
        </div>
        <div className="gap-tally-cell">
          <Field
            label="Receipt total, as read"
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
            hint={
              readTotals.length > 1
                ? `Read as ${readTotals.map(money).join(' and ')}. Type the one printed on the paper.`
                : 'Change it if it doesn’t match the paper.'
            }
          />
        </div>
        <div className={canUse ? 'gap-status is-ok' : 'gap-status is-off'} role="status" aria-live="polite">
          <p className="gap-status-head num">{status.head}</p>
          <p>{status.why}</p>
        </div>
      </div>

      <div className="gap-table-wrap">
        <table className="gap-table">
          <thead>
            <tr>
              <th scope="col">Item</th>
              <th scope="col" className="num-col">
                Line total
              </th>
              <th scope="col">
                <span className="visually-hidden">Remove</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {/* The likely misreads first, so the first look at the paper is the useful one. */}
            {order.map((at, n) => {
              const line = draft.lines[at];
              if (line === undefined) return null;
              const heading =
                flagged.size > 0 && n === 0
                  ? 'Check these first'
                  : flagged.size > 0 && n === flagged.size
                    ? `The other ${draft.lines.length - flagged.size} lines`
                    : null;
              return [
                heading !== null && (
                  <tr key={`h-${heading}`} className="gap-group">
                    <th scope="colgroup" colSpan={3}>
                      {heading}
                    </th>
                  </tr>
                ),
              <tr key={`${at}-${line.description}`} className={flagged.has(at) ? 'gap-row is-check' : 'gap-row'}>
                <th scope="row">
                  <span className="gap-desc">{line.description}</span>
                  {flagged.has(at) && <span className="gap-flag">Same item, different price</span>}
                  {changed.has(at) && <span className="muted gap-note">Changed by you</span>}
                </th>
                <td className="num-col">
                  <input
                    className="gap-price num"
                    inputMode="decimal"
                    autoComplete="off"
                    aria-label={`Line total for ${line.description}`}
                    value={typed.get(at) ?? typedCents(line.lineTotalCents)}
                    onChange={(e) => setPrice(at, e.target.value)}
                  />
                </td>
                <td>
                  <button
                    type="button"
                    className="ghost sm"
                    onClick={() => remove(at)}
                    aria-label={`Not on the receipt: ${line.description}`}
                  >
                    Not on receipt
                  </button>
                </td>
              </tr>,
              ];
            })}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">Lines read</th>
              <td className="num-col num">{gap.sumCents === null ? 'Not known' : money(gap.sumCents)}</td>
              <td />
            </tr>
          </tfoot>
        </table>
      </div>

      {!canUse && (
        <details className="gap-missed">
          <summary>A line is on the receipt but missing here</summary>
          <div className="gap-add">
            <Field label="Item, as printed" autoComplete="off" value={newName} onChange={setNewName} required />
            <Field
              label="Its line total"
              autoComplete="off"
              inputMode="decimal"
              numeric
              value={newPrice}
              onChange={setNewPrice}
              required
            />
            <button
              type="button"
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
          </div>
        </details>
      )}

      <div className="gap-bar">
        <p className={canUse ? 'gap-bar-status is-ok' : 'gap-bar-status'} aria-hidden="true">
          {status.head}
        </p>
        <div className="actions">
          <button type="button" className="ghost" onClick={onCancel}>
            Discard
          </button>
          <button type="button" className="primary" disabled={!canUse} onClick={() => onDone(draft)}>
            Use this reading
          </button>
        </div>
      </div>
    </section>
  );
}
