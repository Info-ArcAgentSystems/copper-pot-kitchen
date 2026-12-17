/**
 * Read a receipt again — up to a few times — until a reading adds up.
 *
 * FOUND LIVE: with the photo prepared properly, the Aldi receipt came back 68
 * lines summing to €135.38 against a printed €136.39: one line short. Two reads
 * of the same picture differ a little; one of them is often whole. And only a
 * whole one can pass `reconcileReason` — the lines must sum EXACTLY to a total
 * printed on the receipt (and match its item count when it prints one) — so
 * keeping the first reading that passes is safe. A reading that fails is never
 * used, merged or "corrected"; the next one starts from the picture again.
 *
 * Nothing is told to the model between tries — not the total, not the gap.
 * Asked to "find €1.01", a model can produce a line costing €1.01.
 */
import { notAnInvoiceReason, reconcileReason, type InvoiceRead } from './invoice';

export type Reading = { kind: 'read'; read: InvoiceRead } | { kind: 'unresolved'; reason: string };

export type Settled =
  | { readonly kind: 'read'; readonly read: InvoiceRead; readonly tries: number }
  | {
      readonly kind: 'refused';
      readonly reason: string;
      /** The last reading, when it was refused ONLY for not adding up — for him to fix by hand. */
      readonly closest?: InvoiceRead;
    };

export const READ_TRIES = 3;

/**
 * Every line with no price is one the scanner itself named as unreadable.
 *
 * FOUND IN TESTING (16 Dec): a price under a coffee stain came back blank —
 * correctly, with "price obscured" against that line — and the receipt was then
 * read twice more, about a minute, for a figure no reading can see. The gap
 * screen asks him for it instead.
 */
export function hiddenOnThePage(read: InvoiceRead): boolean {
  const blank = read.lines.filter((l) => l.lineTotalCents === null && (l.foreignCheckCents ?? null) === null);
  if (blank.length === 0) return false;
  const said = read.uncertain.map((u) => `${u.field} ${u.saw ?? ''}`.toLowerCase());
  // Named by the line's own words…
  const named = blank.filter((l) => said.some((s) => s.includes(l.description.toLowerCase())));
  // …or by position ("lines[3]: price obscured by black mark" — FOUND IN TESTING,
  // 17 Dec). A position can't be trusted once pieces are merged, so instead count
  // the notes that plainly say a price can't be seen: one per blank line, never
  // one note excusing several.
  const unseen = said.filter((s) => HIDDEN.test(s) && !named.some((l) => s.includes(l.description.toLowerCase())));
  return blank.length - named.length <= unseen.length;
}

/** Words for a price that is on the page but cannot be read. */
const HIDDEN = /\b(obscur\w*|covered|illegible|unreadable|not readable|can(no|')t (be )?read|smudg\w*|stain\w*|torn|blot\w*|mark(ed)? over|hidden)\b/i;

export async function readUntilItAddsUp(
  attempt: () => Promise<Reading>,
  tries: number = READ_TRIES,
  onRetry?: (next: number, of: number) => void,
): Promise<Settled> {
  let last = '';
  let closest: InvoiceRead | undefined;
  for (let n = 1; n <= tries; n += 1) {
    if (n > 1) onRetry?.(n, tries);
    const reply = await attempt();
    // The scanner failing is not a misreading — reading again won't fix a key.
    if (reply.kind === 'unresolved') return { kind: 'refused', reason: reply.reason };
    // Not an invoice is the page, not the reading.
    const notOne = notAnInvoiceReason(reply.read);
    if (notOne !== null) return { kind: 'refused', reason: notOne };
    const off = reconcileReason(reply.read);
    if (off === null) return { kind: 'read', read: reply.read, tries: n };
    last = off;
    closest = reply.read;
    // A price the scanner says it cannot see (under a stain, torn off) will not
    // appear on a second reading of the same photo. Straight to him.
    if (hiddenOnThePage(reply.read)) break;
  }
  return {
    kind: 'refused',
    reason:
      tries > 1 && !(closest !== undefined && hiddenOnThePage(closest))
        ? `Read ${tries} times, and no reading added up. The last one: ${last}`
        : last,
    ...(closest === undefined ? {} : { closest }),
  };
}
