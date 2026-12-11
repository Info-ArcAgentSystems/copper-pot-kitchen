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
  }
  return {
    kind: 'refused',
    reason:
      (tries > 1 ? `Read ${tries} times, and no reading added up. The last one: ${last}` : last) +
      (closest?.readBy ? ` (Read by ${closest.readBy}.)` : ''),
    ...(closest === undefined ? {} : { closest }),
  };
}
