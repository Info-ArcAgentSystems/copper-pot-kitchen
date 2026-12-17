/**
 * Sending the photo, and refusing what comes back when it is not a job sheet.
 *
 * The client half of the scanner. It mirrors `sous/askSous.ts` deliberately —
 * same failure wording, same "returns a reason, never throws" contract — because
 * the two features fail in the same places and the owner should not have to
 * learn two vocabularies for the same problem.
 *
 * NO PROVIDER KEY IS REACHABLE FROM HERE. It lives in a Supabase function
 * secret, read by Deno inside the edge function. It is deliberately not a
 * `VITE_` variable: Vite INLINES those into the browser bundle at build time.
 *
 * This file does not know which provider read the photo, and nothing in `src/`
 * does. The function returns fields; who produced them is not our business.
 *
 * NO BROWSER GLOBALS. Downscaling the photo needs a canvas, so it lives beside
 * the screen in `features/scan/scaleImage.ts` rather than here. That is not
 * tidiness: `tsconfig.test.json` compiles without `lib: DOM` precisely so that a
 * test needing a browser global fails to build, and this module is imported by
 * tests. The split keeps the validation — the part with the Rule 8 decisions in
 * it — runnable under plain Node.
 */

import type { JobSheetRead } from './jobSheet';
import type { BlockRead, PageRead, SittingRead } from './page';
import type { InvoiceRead } from './invoice';

type InvoiceLine = InvoiceRead['lines'][number];
import type { RecipeCardRead } from './recipeCard';
import { toCents } from '../data/mappers';
import type { YieldType } from '../engine/types';

export type ScanReply =
  | { readonly kind: 'read'; readonly read: JobSheetRead }
  /** Stated in words the owner can act on, never a stack trace. */
  | { readonly kind: 'unresolved'; readonly reason: string };

/** A whole page: every booking on it, under the heading it was written under. */
export type PageReply =
  | { readonly kind: 'read'; readonly page: PageRead }
  | { readonly kind: 'unresolved'; readonly reason: string };

export type RecipeCardReply =
  | { readonly kind: 'read'; readonly read: RecipeCardRead }
  | { readonly kind: 'unresolved'; readonly reason: string };

/** The menu mode: dish NAMES only, and nothing about what they contain. */
export type MenuReply =
  | { readonly kind: 'read'; readonly dishes: readonly string[] }
  | { readonly kind: 'unresolved'; readonly reason: string };

export type InvoiceReply =
  | { readonly kind: 'read'; readonly read: InvoiceRead }
  | { readonly kind: 'unresolved'; readonly reason: string };

/** A string field, or null. Anything else the model produced is discarded. */
const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value : null;

/**
 * A count, or null.
 *
 * Rule 8 at the parse boundary: a non-integer, a negative, or a string that
 * happens to look like a number all become null rather than being coerced.
 * `Number("a few")` is NaN, and a NaN reaching the engine is a silent zero.
 */
const count = (value: unknown): number | null =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;

/**
 * A measured amount, or null.
 *
 * Unlike `count`, decimals are legitimate — 1.5 kg of mince is an ordinary line
 * on a card. Everything else is refused: NaN and Infinity both survive a bare
 * `typeof === 'number'` and both reach the engine as a silently wrong figure.
 */
const amount = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;

/** The three `uncertain` shapes are identical, so the narrowing is too. */
const uncertainties = (
  value: unknown,
): { field: string; saw: string | null }[] =>
  Array.isArray(value)
    ? value.map((u) => ({
        field: text((u as { field?: unknown })?.field) ?? 'something',
        saw: text((u as { saw?: unknown })?.saw),
      }))
    : [];

/**
 * A number the model may have sent as text.
 *
 * THE BUG THIS EXISTS FOR: every numeric field on an invoice came back
 * unreadable while the names came through fine, because `text()` accepts a
 * string and the numeric narrowers demanded `typeof === 'number'`. Models
 * routinely quote numbers — "5", "45.00", "€45.00" — and each of those was
 * thrown away.
 *
 * READS WHAT IS PRINTED, NEVER GUESSES. Currency symbols and thousands
 * separators are stripped because they are notation, not value. Anything left
 * over after that returns null: "about 5" and "5-6" are not numbers, and turning
 * them into one would be exactly the invention Rule 8 forbids.
 *
 * A lone comma is refused rather than interpreted. "45,50" is forty-five point
 * five to a French supplier and four thousand five hundred and fifty to an Irish
 * one, and there is no way to tell from the string which was meant.
 */
const numeric = (value: unknown): number | null => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;

  // Only the euro sign is notation here. "£6.45" is not 6.45 of HIS money, so a
  // pound or dollar figure is not a number this app can use — null, and the
  // invoice reader decides what to say about it.
  if (/[£$]/u.test(value)) return null;
  let cleaned = value.trim().replace(/€/gu, '').trim();

  // Thousands separators only in the shape that can only be thousands: 1,250 or
  // 1,250,000. A bare "45,50" is ambiguous and falls through to the residue check.
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(cleaned)) {
    cleaned = cleaned.replace(/,/gu, '');
  }

  if (!/^\d+(\.\d+)?$/.test(cleaned)) return null;

  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
};

/**
 * A quantity that may have arrived with its unit attached.
 *
 * The model is asked for them separately, but "5 kg" in the quantity field is a
 * plausible thing for it to send. Splitting on an exact `number unit` shape is
 * READING, not guessing — anything less tidy returns null and the line is
 * flagged.
 */
const quantityAndUnit = (
  rawQuantity: unknown,
  rawUnit: unknown,
): { quantity: number | null; unit: string | null } => {
  const unit = text(rawUnit);
  const direct = numeric(rawQuantity);
  if (direct !== null) return { quantity: direct, unit };

  if (typeof rawQuantity === 'string') {
    const split = /^\s*([\d.,]+)\s*([A-Za-z]+)\s*$/u.exec(rawQuantity);
    if (split !== null) {
      const amountPart = numeric(split[1]);
      if (amountPart !== null) return { quantity: amountPart, unit: unit ?? (split[2] ?? null) };
    }
  }

  return { quantity: null, unit };
};

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.map(text).filter((s): s is string => s !== null) : [];

/**
 * Validate the reply into the shape the review expects.
 *
 * Every field is narrowed rather than trusted. The model is not an adversary,
 * but it is a component that can be wrong, and a malformed field that reached
 * the review as `undefined` would read as "not on the sheet" — which is a
 * different statement from "the model returned rubbish here".
 */
export function validateScan(raw: unknown): ScanReply {
  if (typeof raw !== 'object' || raw === null) {
    return { kind: 'unresolved', reason: 'The scanner did not reply with anything usable.' };
  }

  const candidate = raw as { read?: unknown; reason?: unknown };

  if (typeof candidate.reason === 'string' && candidate.read === undefined) {
    return { kind: 'unresolved', reason: candidate.reason };
  }

  if (typeof candidate.read !== 'object' || candidate.read === null) {
    return { kind: 'unresolved', reason: 'Nothing readable came back for that photo.' };
  }

  const r = candidate.read as Record<string, unknown>;

  return {
    kind: 'read',
    read: {
      customer: text(r['customer']),
      property: text(r['property']),
      serviceDate: text(r['serviceDate']),
      serviceTime: text(r['serviceTime']),
      serviceType: text(r['serviceType']),
      guests: count(r['guests']),
      guestsWording: text(r['guestsWording']),
      dishes: strings(r['dishes']),
      dietaries: Array.isArray(r['dietaries'])
        ? r['dietaries']
            .map((d) => text((d as { wording?: unknown })?.wording))
            .filter((w): w is string => w !== null)
            .map((wording) => ({ wording }))
        : [],
      notes: text(r['notes']),
      uncertain: Array.isArray(r['uncertain'])
        ? r['uncertain'].map((u) => ({
            field: text((u as { field?: unknown })?.field) ?? 'something',
            saw: text((u as { saw?: unknown })?.saw),
          }))
        : [],
    },
  };
}

const dietaryWords = (value: unknown): { wording: string }[] =>
  Array.isArray(value)
    ? value
        .map((d) => text((d as { wording?: unknown })?.wording))
        .filter((w): w is string => w !== null)
        .map((wording) => ({ wording }))
    : [];

/**
 * One booking off the page, narrowed field by field.
 *
 * A date or time in the wrong shape is not thrown away: it moves to the
 * verbatim field beside it ("7/7.30pm" sent as a time becomes the time
 * WORDING), so the owner still sees what the sheet said.
 */
function sittingFrom(raw: unknown): SittingRead {
  const s = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;

  const date = text(s['serviceDate']);
  const time = text(s['serviceTime']);
  const dateOk = date !== null && /^\d{4}-\d{2}-\d{2}$/.test(date.trim());
  const timeOk = time !== null && /^\d{2}:\d{2}$/.test(time.trim());

  return {
    dayWritten: text(s['dayWritten']) ?? (dateOk ? null : date),
    serviceDate: dateOk ? date.trim() : null,
    serviceTime: timeOk ? time.trim() : null,
    timeWording: text(s['timeWording']) ?? (timeOk ? null : time),
    serviceType: text(s['serviceType']),
    guests: count(s['guests']),
    guestsWording: text(s['guestsWording']),
    dishes: strings(s['dishes']),
    dietaries: dietaryWords(s['dietaries']),
    notes: text(s['notes']),
    uncertain: uncertainties(s['uncertain']),
  };
}

/**
 * Validate a page: every booking under its heading.
 *
 * DEPLOY-ORDER SAFE. The browser and the edge function ship separately, so for
 * a while one may be newer than the other. A reply with `blocks` is the page
 * shape; a reply without is an older function's single job, and it is read as
 * a page with one heading and one booking — exactly what it always meant.
 */
/**
 * THE WRONG PAGE IN THE WRONG SCANNER — the reason to show, or null.
 *
 * FOUND IN TESTING (17 Dec): a shop receipt scanned as a recipe card became a
 * "recipe" of ten groceries, with a save button. Every scanner now reports what
 * the page is; a page of another kind is refused here, whole, with the scanner
 * to use instead. A reply from before the scanner reported it (no
 * documentKind) is read as before.
 */
export function wrongPageReason(r: Record<string, unknown>, expected: string): string | null {
  if (r['documentKind'] !== 'other') return null;
  const looksLike = text(r['documentLooksLike']) ?? 'something else';
  const l = looksLike.toLowerCase();
  const instead = /receipt|invoice|till|bill\b/.test(l)
    ? ' Scan it under Invoice.'
    : /menu/.test(l)
      ? ' Scan it under Menu.'
      : /recipe/.test(l)
        ? ' Scan it under Recipe card.'
        : /booking|job sheet|catering|schedule/.test(l)
          ? ' Scan it under Job sheet.'
          : '';
  return `This doesn’t look like ${expected} — it looks like ${looksLike}. Nothing was read from it.${instead}`;
}

export function validatePage(raw: unknown): PageReply {
  const single = validateScan(raw);
  if (single.kind === 'unresolved') return single;

  const r = (raw as { read: Record<string, unknown> }).read;
  const wrong = wrongPageReason(r, 'a job sheet');
  if (wrong !== null) return { kind: 'unresolved', reason: wrong };

  if (Array.isArray(r['blocks'])) {
    const blocks: BlockRead[] = r['blocks'].map((b) => {
      const block = (typeof b === 'object' && b !== null ? b : {}) as Record<string, unknown>;
      return {
        customer: text(block['customer']),
        property: text(block['property']),
        // Absent from replies sent before the scanner read phone numbers.
        phone: text(block['phone']),
        sittings: Array.isArray(block['sittings']) ? block['sittings'].map(sittingFrom) : [],
      };
    });

    return {
      kind: 'read',
      page: {
        pageHeader: text(r['pageHeader']),
        blocks,
        unplaced: strings(r['unplaced']),
        uncertain: uncertainties(r['uncertain']),
      },
    };
  }

  const s = single.read;
  return {
    kind: 'read',
    page: {
      pageHeader: null,
      blocks: [
        {
          customer: s.customer,
          property: s.property,
          phone: null,
          sittings: [
            {
              dayWritten: null,
              serviceDate: s.serviceDate,
              serviceTime: s.serviceTime,
              timeWording: null,
              serviceType: s.serviceType,
              guests: s.guests,
              guestsWording: s.guestsWording,
              dishes: s.dishes,
              dietaries: s.dietaries,
              notes: s.notes,
              uncertain: s.uncertain,
            },
          ],
        },
      ],
      unplaced: [],
      uncertain: [],
    },
  };
}

export interface ScanOptions {
  readonly url: string;
  readonly token: string;
  /** Injected so the client is testable without a network. */
  readonly send?: typeof fetch;
}

/**
 * Send the photo. Returns a read or a stated refusal, never a throw.
 *
 * "Not set up on this project yet" is a real state — the function ships on a
 * separate deploy from the app, so the UI can exist before it does. Worded as
 * itself rather than as a generic failure.
 */
/**
 * The shared transport.
 *
 * One function for all three modes, because everything except the validator is
 * identical — the same endpoint, auth, and the same three failure sentences. A
 * copy per mode would be three places to fix the next one.
 */
async function postScan(
  image: string | readonly string[],
  mode: 'job_sheet' | 'recipe_card' | 'invoice' | 'menu',
  options: ScanOptions,
  part?: { readonly index: number; readonly of: number },
): Promise<{ ok: true; body: unknown } | { ok: false; reason: string }> {
  const send = options.send ?? fetch;

  let response: Response;
  try {
    response = await send(options.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${options.token}`,
      },
      // Pieces of one long receipt go as `images`, top to bottom; `image` stays
      // the first piece so an older deployed function still reads something —
      // and the total check refuses what it could not read whole.
      body: JSON.stringify(
        typeof image === 'string'
          ? { image, mode, ...(part === undefined ? {} : { part }) }
          : { image: image[0], images: image, mode },
      ),
    });
  } catch {
    return {
      ok: false,
      reason: 'Could not reach the scanner. Check the connection, or type it in directly.',
    };
  }

  if (!response.ok) {
    return {
      ok: false,
      // "Not set up on this project yet" is a real state — the function ships on
      // a separate deploy from the app, so the UI can exist before it does.
      reason:
        response.status === 404
          ? 'The scanner is not set up on this project yet.'
          : `The scanner could not read that (${response.status}).`,
    };
  }

  try {
    return { ok: true, body: await response.json() };
  } catch {
    return { ok: false, reason: 'The scanner replied with something unreadable.' };
  }
}

/** The envelope check the three validators share. */
function unwrap(raw: unknown): { ok: true; read: Record<string, unknown> } | { ok: false; reason: string } {
  if (typeof raw !== 'object' || raw === null) {
    return { ok: false, reason: 'The scanner did not reply with anything usable.' };
  }

  const candidate = raw as { read?: unknown; reason?: unknown };

  if (typeof candidate.reason === 'string' && candidate.read === undefined) {
    return { ok: false, reason: candidate.reason };
  }

  if (typeof candidate.read !== 'object' || candidate.read === null) {
    return { ok: false, reason: 'Nothing readable came back for that photo.' };
  }

  return { ok: true, read: candidate.read as Record<string, unknown> };
}

export async function parseJobSheet(image: string, options: ScanOptions): Promise<PageReply> {
  const sent = await postScan(image, 'job_sheet', options);
  return sent.ok ? validatePage(sent.body) : { kind: 'unresolved', reason: sent.reason };
}

/**
 * A recipe card.
 *
 * `qty` is narrowed by `amount`, which lets a decimal through and refuses NaN.
 * A component whose qty survives as null is routed to `unquantified` by
 * `reviewRecipeCard` — deterministically, in code, not by the model (Rule 8).
 */
export function validateRecipeCard(raw: unknown): RecipeCardReply {
  const envelope = unwrap(raw);
  if (!envelope.ok) return { kind: 'unresolved', reason: envelope.reason };

  const r = envelope.read;
  const wrong = wrongPageReason(r, 'a recipe card');
  if (wrong !== null) return { kind: 'unresolved', reason: wrong };
  const yieldRead = text(r['yieldType']);

  return {
    kind: 'read',
    read: {
      name: text(r['name']),
      course: text(r['course']),
      // Anything that is not one of the two known yields becomes null, which the
      // review turns into a gap. A yield defaulted to per_person would silently
      // rescale every quantity on the card.
      yieldType:
        yieldRead === 'per_person' || yieldRead === 'batch' ? (yieldRead as YieldType) : null,
      portionsPerBatch: count(r['portionsPerBatch']),
      batchUnit: text(r['batchUnit']),
      components: Array.isArray(r['components'])
        ? r['components']
            .map((c) => {
              const component = c as Record<string, unknown>;
              const name = text(component['name']);
              return name === null
                ? null
                : { name, qty: amount(component['qty']), unit: text(component['unit']) };
            })
            .filter((c): c is { name: string; qty: number | null; unit: string | null } => c !== null)
        : [],
      method: text(r['method']),
      uncertain: uncertainties(r['uncertain']),
    },
  };
}

export async function parseRecipeCard(
  image: string,
  options: ScanOptions,
): Promise<RecipeCardReply> {
  const sent = await postScan(image, 'recipe_card', options);
  return sent.ok ? validateRecipeCard(sent.body) : { kind: 'unresolved', reason: sent.reason };
}

/**
 * The currency an invoice is printed in, when it is not the euro.
 *
 * From what the model COPIED off the page ("£", "GBP", "STG") — or, when it
 * copied nothing, from a pound or dollar sign on a line total it quoted. A euro
 * sign, "EUR", or nothing printed at all is null: euro, as before.
 */
/**
 * A figure for CHECKING a receipt against its own total — never for pricing.
 * A pound or dollar sign is allowed here (it is stripped), because a sterling
 * receipt must still add up before its items are offered as ingredients.
 */
/**
 * A total labelled as before VAT: "ex VAT", "excl. VAT", "net", "nett",
 * "sub total", "before VAT". See `beforeVatTotals` in invoice.ts.
 */
const BEFORE_VAT = /\b(ex\.?\s*vat|excl(\.|uding|usive)?\b|nett?\b|sub\s*-?\s*total|before\s+vat|goods\s+total\s*\(?\s*ex)/i;

function checkFigure(value: unknown): number | null {
  if (typeof value === 'string') return numeric(value.replace(/[£$]/gu, ''));
  return numeric(value);
}

/**
 * A description without the shop's article number in front of it.
 *
 * FOUND LIVE (11 Dec): Aldi prints a six-digit product code before each item
 * ("340814 SS BABY POTATO"). Read in pieces, some pieces kept it and some did
 * not — so one item came back under two names, and "Add all" would have made
 * two ingredients of it. The code identifies the shop's stock, not the food;
 * a leading run of five or more digits followed by a space is taken off. A
 * number that is part of a name ("7UP", "2L", "500G") is never five digits at
 * the start.
 */
export function withoutArticleCode(description: string | null): string | null {
  if (description === null) return null;
  const stripped = description.replace(/^\s*\d{5,}\s+(?=\S)/u, '').trim();
  return stripped === '' ? description : stripped;
}

/** The product code at the front of a description ("340814 SS BABY POTATO" → "340814"). */
export function articleCodeOf(description: string | null): string | null {
  if (description === null) return null;
  const m = /^\s*(\d{5,})\s+\S/u.exec(description);
  return m === null ? null : (m[1] ?? null);
}

/** A VAT-rate summary row: optional VAT code, a percentage, then net/VAT words. */
const VAT_ROW = /^\s*[A-Z]?\s*\d{1,2}(?:[.,]\d+)?\s*%\s*(?:net|vat|tax)?\b/i;

export function foreignCurrencyOf(
  printed: string | null,
  lines: readonly Record<string, unknown>[],
): string | null {
  /*
   * Only a RECOGNISED foreign currency makes a receipt foreign. FOUND LIVE: Aldi
   * prints a VAT code after every price ("2.79 D", "0.99 E"); one piece of a
   * receipt reported "E" as its currency, the whole receipt was taken as
   * foreign — and a foreign receipt skips the total check. Anything this list
   * does not know is not evidence of another currency, so it is not treated as
   * one.
   */
  if (printed !== null && printed.trim() !== '') {
    const p = printed.trim();
    if (/£|\bgbp\b|\bstg\b|sterling|\bpounds?\b/i.test(p)) return p;
    if (/\$|\busd\b|\bdollars?\b/i.test(p)) return p;
  }
  for (const line of lines) {
    const raw = line['lineTotalPrinted'];
    if (typeof raw !== 'string') continue;
    if (raw.includes('£')) return '£';
    if (raw.includes('$')) return '$';
  }
  return null;
}

/**
 * An invoice.
 *
 * Note what is NOT narrowed here, because it is not read: any price per unit or
 * per pack. `InvoiceRead` has no field for one, so there is nothing for a model
 * to have divided.
 */
export function validateInvoice(raw: unknown): InvoiceReply {
  const envelope = unwrap(raw);
  if (!envelope.ok) return { kind: 'unresolved', reason: envelope.reason };

  const r = envelope.read;
  const rawLines: readonly Record<string, unknown>[] = Array.isArray(r['lines'])
    ? (r['lines'] as Record<string, unknown>[])
    : [];
  const foreign = foreignCurrencyOf(text(r['currencyPrinted']), rawLines);

  return {
    kind: 'read',
    read: {
      supplier: text(r['supplier']),
      invoiceDate: text(r['invoiceDate']),
      foreignCurrency: foreign,
      euroPrinted: /€|\beur(o|os)?\b/i.test(text(r['currencyPrinted']) ?? ''),
      readBy: typeof (raw as { readBy?: unknown }).readBy === 'string' ? ((raw as { readBy: string }).readBy) : null,
      printedTotalsCents: Array.isArray(r['totalsPrinted'])
        ? (r['totalsPrinted'] as unknown[]).flatMap((t) => {
            const amount =
              t !== null && typeof t === 'object' ? checkFigure((t as Record<string, unknown>)['amount']) : null;
            return amount === null ? [] : [toCents(amount) as number];
          })
        : [],
      beforeVatTotalsCents: Array.isArray(r['totalsPrinted'])
        ? (r['totalsPrinted'] as unknown[]).flatMap((t) => {
            if (t === null || typeof t !== 'object') return [];
            const label = text((t as Record<string, unknown>)['label']) ?? '';
            if (!BEFORE_VAT.test(label)) return [];
            const amount = checkFigure((t as Record<string, unknown>)['amount']);
            return amount === null ? [] : [toCents(amount) as number];
          })
        : [],
      printedItemCount: (() => {
        const n = numeric(r['itemCountPrinted']);
        return n !== null && Number.isInteger(n) && n > 0 ? n : null;
      })(),
      notAnInvoice:
        r['documentKind'] === 'other' ? (text(r['documentLooksLike']) ?? 'something else') : null,
      lines: rawLines.length > 0
        ? rawLines
            .map((line): InvoiceLine | null => {
              const rawDescription = text(line['description']);
              const description = withoutArticleCode(rawDescription);
              // The shop's code: as the model reported it, or — when it left the
              // code in the description — taken from there. Digits only.
              const reportedCode = text(line['articleCode']);
              const articleCode =
                reportedCode !== null && /^\d{4,}$/.test(reportedCode.trim())
                  ? reportedCode.trim()
                  : articleCodeOf(rawDescription);
              // Only an explicit false skips a line by default; anything else is food.
              const food = line['isFood'] === false ? false : null;
              // A VAT summary row ("C 13.5% Net 3.25") is not something bought.
              // FOUND LIVE: read as three extra "items". Dropping it cannot help
              // a wrong reading pass — the bought lines must still sum to the total.
              if (description !== null && VAT_ROW.test(description)) return null;
              if (description === null) return null;

              const measured = quantityAndUnit(line['quantity'], line['unit']);

              /**
               * THE CENTS BOUNDARY, and the only place the scale changes.
               *
               * The model reports `lineTotalPrinted` exactly as it appears on the
               * page — 45.00 for a €45.00 line. `toCents` multiplies by a hundred,
               * reusing the same conversion the database mapper uses so there is
               * one definition of what a euro is worth (Rule 5).
               *
               * The FIELD IS RENAMED deliberately. The old schema asked the model
               * for cents, so an old deployed function still returns `lineTotal`.
               * Looking for a different name means a stale function produces a
               * VISIBLE "could not be read" rather than feeding 4500 into a parser
               * that would read it as €4500 — a hundredfold error in the opposite
               * direction, silent, during the window between the two deploys.
               */
              const printed = numeric(line['lineTotalPrinted']);

              // A foreign page keeps the figure for him to SEE, and none for the costing.
              if (foreign !== null) {
                const raw = line['lineTotalPrinted'];
                const shown =
                  typeof raw === 'number' && Number.isFinite(raw)
                    ? `${foreign} ${raw.toFixed(2)}`
                    : typeof raw === 'string' && raw.trim() !== ''
                      ? raw.trim()
                      : null;
                const figure = checkFigure(raw);
                return {
                  description,
                  quantity: measured.quantity,
                  unit: measured.unit,
                  lineTotalCents: null,
                  printedForeign: shown,
                  foreignCheckCents: figure === null ? null : (toCents(figure) as number),
                  articleCode,
                  food,
                };
              }

              return {
                description,
                quantity: measured.quantity,
                unit: measured.unit,
                lineTotalCents: printed === null ? null : (toCents(printed) as number),
                articleCode,
                food,
              };
            })
            .filter(
(l): l is InvoiceLine => l !== null,
            )
        : [],
      uncertain: uncertainties(r['uncertain']),
    },
  };
}

export async function parseInvoice(
  image: string | readonly string[],
  options: ScanOptions,
  /** Which piece of one long receipt this is, when it is one. */
  part?: { readonly index: number; readonly of: number },
): Promise<InvoiceReply> {
  const sent = await postScan(image, 'invoice', options, part);
  return sent.ok ? validateInvoice(sent.body) : { kind: 'unresolved', reason: sent.reason };
}


// ---------------------------------------------------------------------------
// Menu — names only
// ---------------------------------------------------------------------------

/**
 * The narrowest validator here, and deliberately so.
 *
 * A menu gives NAMES. Anything the model might add about what a dish contains
 * would be memory rather than reading, and this mode has no field for it to land
 * in. Blank entries are dropped rather than kept as empty strings: a nameless
 * dish is nothing to search for.
 */
export function validateMenu(raw: unknown): MenuReply {
  const envelope = unwrap(raw);
  if (!envelope.ok) return { kind: 'unresolved', reason: envelope.reason };

  const wrong = wrongPageReason(envelope.read, 'a menu');
  if (wrong !== null) return { kind: 'unresolved', reason: wrong };

  const dishes = Array.isArray(envelope.read['dishes'])
    ? envelope.read['dishes']
        .map((d) => text(d))
        .filter((d): d is string => d !== null)
    : [];

  return { kind: 'read', dishes };
}

export async function parseMenu(image: string, options: ScanOptions): Promise<MenuReply> {
  const sent = await postScan(image, 'menu', options);
  return sent.ok ? validateMenu(sent.body) : { kind: 'unresolved', reason: sent.reason };
}
