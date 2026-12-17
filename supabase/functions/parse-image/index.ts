/**
 * parse-image — read a photographed job sheet into fields. Nothing else.
 *
 * DENO, not the browser bundle. `OPENAI_API_KEY` is a Supabase function secret
 * read here at runtime, so it never enters the client build — the SAME secret
 * ask-sous uses, on the same project. It must NEVER be renamed with a `VITE_`
 * prefix: Vite inlines those into the bundle and the key would ship to every
 * visitor.
 *
 * THIS FUNCTION DOES NO ARITHMETIC AND IMPORTS NO ENGINE CODE (Rule 2).
 *
 * It also RESOLVES NOTHING. It returns what it read, verbatim — it is never told
 * which customers, properties or recipes exist, and could not match against them
 * if it were. That matching happens in the browser, in `src/scan/jobSheet.ts`,
 * through the same matcher Ask Sous uses. The reason is Rule 5: two matchers
 * would eventually disagree about whether a customer already exists, and the
 * scanner would quietly create a duplicate of someone already in the book.
 *
 * FLAG, NEVER INVENT (Rule 8). Every field in the schema is nullable and the
 * model is required to return an `uncertain` list. An unreadable guest count is
 * null plus an entry naming it — not the number it probably was. This is the
 * single most important instruction in the file, because a guessed figure here
 * becomes an ordinary-looking value the moment it is saved.
 *
 * `tool_choice: 'required'` forces the structured shape. The model cannot answer
 * in prose, so there is no free-text path that could carry a narrative summary
 * instead of fields.
 *
 * NOT DEPLOYED BY CLAUDE. Deploy with:
 *   npm run supabase:secrets -- OPENAI_API_KEY=sk-...   (already set for ask-sous)
 *   npm run supabase:deploy:parse-image
 * Both carry --project-ref vhzpwdzrlrcfhxrjawym. See ARCHITECTURE.md: this
 * machine has PCD PROD linked as well, and a bare CLI command goes to that one —
 * which is exactly where the first ask-sous deploy landed.
 */

// @ts-expect-error — Deno's remote import, resolved at deploy time, not by tsc.
import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';

declare const Deno: { env: { get(key: string): string | undefined } };

/** Vision-capable, and the same model ask-sous already proved on this account. */
const MODEL = 'gpt-4o';

/**
 * INVOICES ARE READ BY A STRONGER MODEL.
 *
 * FOUND LIVE (11 Dec): with the receipt photo cropped, straightened and cut into
 * short pieces, gpt-4o read 68 of an Aldi receipt's 69 lines right — and slipped
 * the same price by one line on every read, so the total check refused it every
 * time. Invoices set his prices; they get the model that reads small print best.
 * It is the model his key already runs for recipe search. Settable without a
 * deploy via the PARSE_IMAGE_INVOICE_MODEL secret.
 *
 * FAIL SAFE: if OpenAI refuses the stronger model (retired, not on the key, a
 * parameter it rejects), the same request is sent to MODEL. The total check
 * judges whatever comes back, so a weaker read is refused, not trusted.
 */
const INVOICE_MODEL = Deno.env.get('PARSE_IMAGE_INVOICE_MODEL') ?? 'gpt-5.6-terra';

/**
 * JOB SHEETS AND RECIPE CARDS ARE READ BY THE STRONGER MODEL TOO.
 *
 * FOUND IN TESTING (16–17 Dec, the scanner self-test): on the same photo,
 * gpt-4o dropped a whole booking in about one read in three — once with no
 * trace at all, so nothing downstream could catch it — turned "DEC'26" into
 * DEC"26, and read "Makes 1 loaf" as one portion. The stronger model, on 8
 * reads of the same two sheets, read every booking and every title right, and
 * read the recipe cards identically on every run. A booking left out is a job
 * nobody cooks for; that is worth the stronger model.
 *
 * Menus stay on MODEL: a menu only names dishes to search for, and gpt-4o read
 * them right on every run.
 */
const STRONG_MODES: ReadonlySet<string> = new Set(['invoice', 'job_sheet', 'recipe_card']);

/**
 * CORS, and why every response carries it.
 *
 * The browser sends a preflight OPTIONS before the POST, because the request has
 * `authorization` and a JSON content-type. Without these headers the preflight
 * fails, `fetch` REJECTS rather than returning a status, and the client reports
 * "could not reach" — which is what the first ask-sous deploy did.
 *
 * They go on the error paths too. A 500 with no allow-origin is exactly as
 * invisible to the browser as a 405, so a genuine failure would present as the
 * same misleading "could not reach" instead of the real reason.
 *
 * Invisible to curl, which does not enforce CORS. That is why it shipped.
 */
/**
 * One piece of a long receipt, read on its own. Told so, because a middle piece
 * has no shop name and no total and would otherwise look like "not a receipt".
 */
function partNote(part: unknown): { type: 'text'; text: string }[] {
  if (part === null || typeof part !== 'object') return [];
  const { index, of } = part as { index?: unknown; of?: unknown };
  if (typeof index !== 'number' || typeof of !== 'number' || index < 1 || of < 2 || index > of || of > 12) return [];
  return [
    {
      type: 'text',
      text: `This image is piece ${index} of ${of} of ONE shop receipt, cut between printed lines. It may have no shop name, no date and no total — that is expected; it is still a receipt (documentKind "receipt"). Read every priced line in this piece exactly once, top to bottom, and only the totals actually printed in it.`,
    },
  ];
}

const CORS: Record<string, string> = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
  'access-control-allow-methods': 'POST, OPTIONS',
};

/**
 * ONE PAGE, SEVERAL BOOKINGS.
 *
 * The owner's job sheet is a notebook page, and a page routinely carries more
 * than one booking — a Friday BBQ and a Sunday breakfast under the same
 * "Pandoras Cottage · Aoife" heading. The old schema had room for exactly one
 * job, so the model had to collapse the page and it silently kept whichever
 * booking it landed on. The same photo produced the Sunday job one morning and
 * the Friday job that night, and the other booking simply vanished.
 *
 * So the shape now mirrors how he writes: `blocks` (a heading — venue and
 * customer) each holding `sittings` (one booking line and everything under
 * it). A heading applies to every sitting below it. A line the model cannot
 * place goes in `unplaced` rather than being dropped.
 *
 * THE MODEL STILL INTERPRETS NOTHING. It copies "FRI. 20TH", the page title,
 * "7 and 7.30pm written together" and "16ppl" verbatim. Combining a day with the
 * page title into a date, or "16ppl" into 16, happens in the browser, in tested
 * code (`src/scan/page.ts`), and the owner confirms the result. Every field is
 * nullable and every sitting carries its own `uncertain` list.
 */
const SITTING_SCHEMA = {
  type: 'object',
  properties: {
    dayWritten: {
      type: ['string', 'null'],
      description:
        'The day exactly as THIS booking line writes it — "FRI. 20TH", "Sat 21st". Copy it even when it is all the line says about the date.',
    },
    serviceDate: {
      type: ['string', 'null'],
      description:
        'YYYY-MM-DD ONLY when this one line states a complete date with day, month and year. Do NOT build a date by combining the line with the page title or any other line — the app does that itself and asks the owner to confirm it. Otherwise null.',
    },
    serviceTime: {
      type: ['string', 'null'],
      description:
        'HH:MM, 24-hour, ONLY when one plain time is written. Two times written together, a range, or anything unclear is null — copy the wording into timeWording.',
    },
    timeWording: {
      type: ['string', 'null'],
      description: 'The time exactly as written, whenever any time is written. Never interpreted.',
    },
    serviceType: {
      type: ['string', 'null'],
      description:
        'The style of service as written — BBQ, B.B.Q, buffet, canapes. Words naming the style go here, never in dishes.',
    },
    guests: {
      type: ['integer', 'null'],
      description:
        'ONLY when a bare number with nothing attached is written. "16ppl", "a few", "approx 20", "20-25" and anything smudged are null — copy the wording into guestsWording. NEVER estimate, round or pick the middle of a range.',
    },
    guestsWording: {
      type: ['string', 'null'],
      description: 'The guest count exactly as written, whenever one is written — "16ppl", "a few". Never interpreted.',
    },
    dishes: {
      type: 'array',
      items: { type: 'string' },
      description:
        'Each dish listed under THIS booking, as written, including any count beside it ("10 x Full Irish"). Do not add dishes or courses that are implied but not written.',
    },
    dietaries: {
      type: 'array',
      items: {
        type: 'object',
        properties: { wording: { type: 'string' } },
        required: ['wording'],
      },
      description:
        'Each dietary note under this booking, copied verbatim including any number in it. Never convert to a count — one guest can hold several requirements.',
    },
    notes: { type: ['string', 'null'], description: 'Any other legible note under this booking.' },
    uncertain: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          field: { type: 'string', description: 'Which field of this booking.' },
          saw: { type: ['string', 'null'], description: 'What is actually there, if anything.' },
        },
        required: ['field', 'saw'],
      },
      description:
        'Every field of this booking you could not read confidently. A field that is null because it is illegible MUST appear here.',
    },
  },
  required: [
    'dayWritten', 'serviceDate', 'serviceTime', 'timeWording', 'serviceType', 'guests',
    'guestsWording', 'dishes', 'dietaries', 'notes', 'uncertain',
  ],
};

const JOB_SHEET_TOOL = [
  {
    type: 'function',
    function: {
      name: 'job_sheet',
      description:
        'Report EVERY booking legible on a photographed catering job sheet — a page often holds several. Report only what is written. Anything unreadable or absent is null, and named in `uncertain`.',
      parameters: {
        type: 'object',
        properties: {
          documentKind: {
            type: 'string',
            enum: ['job_sheet', 'other'],
            description:
              'What this page is. "other" for anything that is not a job sheet or list of catering bookings — a shop receipt, a supplier invoice, a menu, a recipe, a list of bookings.',
          },
          documentLooksLike: {
            type: ['string', 'null'],
            description: 'Only when documentKind is "other": a few words for what the page is, e.g. "a shop receipt". Null otherwise.',
          },
          pageHeader: {
            type: ['string', 'null'],
            description: 'The title line at the top of the page, verbatim. It often carries the month and year.',
          },
          blocks: {
            type: 'array',
            description:
              'One entry per heading on the page. A heading names the venue and the customer, and applies to every booking below it until the next heading.',
            items: {
              type: 'object',
              properties: {
                customer: {
                  type: ['string', 'null'],
                  description: 'The customer or client name in this heading, exactly as written, without any phone number. Do not correct spelling.',
                },
                property: {
                  type: ['string', 'null'],
                  description: 'The venue, house or address in this heading, exactly as written.',
                },
                phone: {
                  type: ['string', 'null'],
                  description:
                    'The phone number written in this heading, copied exactly as written. Null when the heading has none. Never a number from anywhere else on the page.',
                },
                sittings: {
                  type: 'array',
                  description: 'One entry per booking under this heading. Never merge two bookings, never drop one.',
                  items: SITTING_SCHEMA,
                },
              },
              required: ['customer', 'property', 'phone', 'sittings'],
            },
          },
          unplaced: {
            type: 'array',
            items: { type: 'string' },
            description: 'Any line you could not put under a booking, verbatim. Nothing on the page is silently left out.',
          },
          uncertain: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                field: { type: 'string' },
                saw: { type: ['string', 'null'] },
              },
              required: ['field', 'saw'],
            },
            description: 'Anything about the page as a whole — its title, its headings — you could not read confidently.',
          },
        },
        required: ['documentKind', 'documentLooksLike', 'pageHeader', 'blocks', 'unplaced', 'uncertain'],
      },
    },
  },
];

const JOB_SHEET_SYSTEM = `You read photographs of handwritten catering job sheets and report what is on them.

A PAGE USUALLY HOLDS SEVERAL BOOKINGS. Report every one of them.
- A HEADING names a venue or a customer, often underlined, often with a phone number. It
  applies to every booking below it until the next heading. Each heading is one entry in
  blocks. The customer's name goes in customer and the phone number in phone, copied as
  written; neither field ever holds the other.
- A BOOKING starts at a line giving a day, a time or a guest count, such as "FRI. 20TH AT
  7PM FOR 13PPL". The lines indented under it (dishes, the style of service, dietary notes)
  belong to that booking. Each booking is one entry in its heading's sittings.
- NEVER merge two bookings into one, and never drop one. Two lines with different days are
  two bookings, even under the same heading. So are two times on the same day.
- A HEADING ALWAYS COMES WITH ITS BOOKINGS. Never report a heading only in uncertain. If you
  are unsure how a heading is spelt, still put it in blocks with every booking written under
  it, and name the doubt in uncertain as well. A booking left out is a job nobody cooks for.
- A line you cannot place under any booking goes in unplaced, verbatim.

YOU REPORT, YOU DO NOT INTERPRET. Copy what is written. Do not correct spelling, do not
expand abbreviations, do not tidy a name into the one you think was meant.

NEVER GUESS A VALUE. If something is smudged, cut off, ambiguous or simply not there, the
field is null and you name it in 'uncertain' with what you can see. A wrong number here
becomes food ordered for the wrong number of people, and once saved it is indistinguishable
from something the owner wrote himself. A null costs him ten seconds; a guess costs a job.

In particular:
- Copy the page's title line into pageHeader, verbatim — it often carries the month and year
  ("WEEKEND 20/21 DEC 2026", "PAUL - CATERING 19/20th DEC'26"). Always fill it when the page
  has a title; it is how every date on the page is worked out. Keep every apostrophe and
  slash exactly as written: "DEC'26" stays "DEC'26", never "DEC 26".
- Copy each booking's day exactly as written into dayWritten ("SAT 21ST", "FRI. 20TH"). Always
  fill it when the booking line gives a day — put only the day there, and the time in
  timeWording. Give serviceDate only when
  that one line states a complete date. Do NOT work a date out by combining a line with the
  title or with another line; the app does that itself and asks the owner to confirm it.
- A guest count is a bare number ONLY when nothing is attached to it. "16ppl", "a few",
  "approx 20", "20-25", or anything you are reading through a smudge goes in guestsWording,
  verbatim, and guests stays null. Never take the middle of a range.
- Always copy the time exactly as written into timeWording. serviceTime is HH:MM only when one
  plain time is written. Two times written together ("7/7.30PM", "7 or 7.30") is NOT one
  time: serviceTime MUST be null. Do not pick the later one, the earlier one, or either.
- Words for the STYLE of service (BBQ, B.B.Q, buffet, canapes) are serviceType, not dishes.
- Copy a dish exactly as written, letter for letter, including any count beside it ("10 x Full
  Irish") and any words written on the same line about it ("gluten free", "(majority wanted
  curry)", "small portion of"). Never translate a dish name or swap it for another spelling:
  "Beef Bourguignon" stays "Beef Bourguignon", never "Beef Burgundy".
- Dietary notes are copied word for word, including any number in them. Do not turn "3
  vegetarians" into a count of anything: one guest can be vegetarian and coeliac at once, so
  these numbers do not add up and are not yours to add.

You are not given the owner's customers, properties or recipes, and you do not need them.
Report the name as written. Matching it to his records happens elsewhere.

Return the job_sheet tool. There is nothing else to return.`;

/**
 * RECIPE CARD.
 *
 * Two refusals specific to this mode, and both are large if broken:
 *
 *   The YIELD is read, never inferred. "Serves 20" is a batch of 20; "150 g per
 *   person" is per person; anything else is null. Guessing it silently multiplies
 *   or divides every quantity on the card by the guest count.
 *
 *   An unreadable quantity leaves `qty` NULL. It does not become a number. The
 *   client routes every null-qty component into `unquantified` by name, so the
 *   ingredient survives without a figure attached to it.
 */
const RECIPE_CARD_TOOL = [
  {
    type: 'function',
    function: {
      name: 'recipe_card',
      description:
        'Report what is legible on a photographed recipe card. Report only what is written. Anything unreadable or absent is null, and named in `uncertain`.',
      parameters: {
        type: 'object',
        properties: {
          documentKind: {
            type: 'string',
            enum: ['recipe', 'other'],
            description:
              'What this page is. "other" for anything that is not a recipe (a card, a page, a handwritten recipe) — a shop receipt, a supplier invoice, a menu, a recipe, a list of bookings.',
          },
          documentLooksLike: {
            type: ['string', 'null'],
            description: 'Only when documentKind is "other": a few words for what the page is, e.g. "a shop receipt". Null otherwise.',
          },
          name: { type: ['string', 'null'], description: 'The recipe name, as written.' },
          course: {
            type: ['string', 'null'],
            description: 'breakfast, main, side or dessert, ONLY if the card says so.',
          },
          yieldType: {
            type: ['string', 'null'],
            enum: ['per_person', 'batch', null],
            description:
              'READ from the card, never worked out. "Serves 20" or "makes 2 trays" is batch. "per person", "per head", "each" is per_person. If the card does not say which, this is null with an `uncertain` entry — do NOT infer it from how big the numbers look.',
          },
          portionsPerBatch: {
            type: ['integer', 'null'],
            description:
              'ONLY when the card states how many portions a batch makes. Never divide anything to get it.',
          },
          batchUnit: {
            type: ['string', 'null'],
            description: 'What one batch is called — tray, pot, gastro. As written.',
          },
          components: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string', description: 'The ingredient, as written.' },
                qty: {
                  type: ['number', 'null'],
                  description:
                    'The number written beside it. NULL if smudged, absent, a range, or a word like "some". Never estimate from the other quantities.',
                },
                unit: {
                  type: ['string', 'null'],
                  description: 'g, kg, ml, each — as written. Null if not written.',
                },
              },
              required: ['name', 'qty', 'unit'],
            },
            description: 'Every ingredient listed, including ones with no quantity beside them.',
          },
          method: { type: ['string', 'null'], description: 'The method text, if legible.' },
          uncertain: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                field: { type: 'string' },
                saw: { type: ['string', 'null'] },
              },
              required: ['field', 'saw'],
            },
          },
        },
        required: ['documentKind', 'documentLooksLike', 'name', 'course', 'yieldType', 'portionsPerBatch', 'batchUnit', 'components', 'method', 'uncertain'],
      },
    },
  },
];

const RECIPE_CARD_SYSTEM = `You read photographs of recipe cards and report what is on them.

YOU REPORT, YOU DO NOT INTERPRET. Copy what is written, including spelling.

NEVER GUESS A QUANTITY. A number you are reading through a smudge, a range, or a word like
"some" or "a handful" means qty is null. The ingredient still goes in the list — it is kept
by name, with no figure. A null costs the owner ten seconds; a guessed 2 kg costs him a
delivery.

THE YIELD IS READ, NOT WORKED OUT. "Serves 20" or "makes 2 trays" is batch. "per person" is
per_person. If the card does not say, yieldType is null and you say so in 'uncertain'. Do not
infer it from how large the numbers look: guessing it multiplies or divides every quantity on
the card by the guest count, and the error is invisible.

Do not convert units. 1.5 kg stays 1.5 kg; it does not become 1500 g.

You are not given the owner's ingredients and do not need them. Report each name as written.
Matching happens elsewhere.

Return the recipe_card tool. There is nothing else to return.`;

/**
 * INVOICE.
 *
 * The mode with the sharpest refusal. There is NO price-per-pack field on this
 * schema and no per-unit field either, because a field the model could fill by
 * dividing is a field it will fill by dividing. It reports the two figures
 * printed on the page; `engine/costing.ts` does the division (Rule 2).
 */
const INVOICE_TOOL = [
  {
    type: 'function',
    function: {
      name: 'invoice',
      description:
        'Report the lines on a photographed supplier invoice, exactly as printed. Do NOT work out any price per unit or per pack — report only the figures on the page.',
      parameters: {
        type: 'object',
        properties: {
          supplier: { type: ['string', 'null'], description: 'The supplier name, as printed.' },
          invoiceDate: {
            type: ['string', 'null'],
            description: 'YYYY-MM-DD, only if the invoice states an unambiguous date.',
          },
          documentKind: {
            type: 'string',
            enum: ['invoice', 'receipt', 'other'],
            description:
              'What this page is. "other" for anything that is not a supplier invoice or a shop receipt — a job sheet, a menu, a recipe, a list of bookings.',
          },
          documentLooksLike: {
            type: ['string', 'null'],
            description: 'Only when documentKind is "other": a few words for what the page is, e.g. "a handwritten list of bookings". Null otherwise.',
          },
          totalsPrinted: {
            type: 'array',
            description:
              'Every TOTAL figure printed on the page — the total, subtotal, goods total, net total, amount due — each exactly as printed. Not VAT amounts, not tendered or change. Empty when none is printed.',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                label: { type: 'string', description: 'The words printed beside it, e.g. "Total", "Goods", "Sub-total".' },
                amount: { type: 'number', description: 'The figure exactly as printed.' },
              },
              required: ['label', 'amount'],
            },
          },
          itemCountPrinted: {
            type: ['number', 'null'],
            description: 'The number of items the receipt says it holds, e.g. 69 for "69 Items". Null when it prints none. Never count the lines yourself.',
          },
          currencyPrinted: {
            type: ['string', 'null'],
            description:
              'The currency symbol or code printed on the page beside the prices or totals — "€", "EUR", "£", "GBP", "STG" — copied as printed. Null when the page prints none. Never inferred from the shop or the address.',
          },
          lines: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                description: { type: 'string', description: 'The line description, as printed, WITHOUT the product code before it.' },
                articleCode: {
                  type: ['string', 'null'],
                  description: 'The shop\'s product code printed before the description ("340814"), digits only, exactly as printed. Null when none is printed.',
                },
                isFood: {
                  type: 'boolean',
                  description: 'True for food and drink a kitchen cooks or serves. False for cleaning products, bags, cloths, sponges, kitchen roll, foil and other household items, and anything else not eaten or drunk.',
                },
                quantity: {
                  type: ['number', 'null'],
                  description:
                    'How much was delivered or bought. The number in the quantity column, as printed. Never a size taken from the item name.',
                },
                unit: {
                  type: ['string', 'null'],
                  description:
                    'The unit in the quantity column — kg, g, L, each, case. As printed. Null when there is no quantity column; never a unit taken from the item name.',
                },
                lineTotalPrinted: {
                  type: ['number', 'null'],
                  description:
                    'The line total EXACTLY AS PRINTED, in the currency on the page. A line reading 45.00 is 45.00. Do NOT convert it, do not scale it, do not add up the column. Read the figure and nothing else.',
                },
              },
              required: ['description', 'articleCode', 'isFood', 'quantity', 'unit', 'lineTotalPrinted'],
            },
          },
          uncertain: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                field: { type: 'string' },
                saw: { type: ['string', 'null'] },
              },
              required: ['field', 'saw'],
            },
          },
        },
        required: ['documentKind', 'documentLooksLike', 'supplier', 'invoiceDate', 'totalsPrinted', 'itemCountPrinted', 'currencyPrinted', 'lines', 'uncertain'],
      },
    },
  },
];

const INVOICE_SYSTEM = `You read photographs of supplier invoices and report the lines on them.

YOU REPORT NUMBERS THAT ARE PRINTED. You do not calculate.

DO NOT WORK OUT A PRICE PER UNIT OR PER PACK. There is no field for one, and there is no
field for one on purpose. Report the quantity delivered and the line total exactly as they
appear. Something else divides them, and it does it the same way every time.

Do not add up columns, do not reconcile a total against its lines, do not apply VAT, do not
convert units or currencies. If a figure is unreadable it is null and you name it in
'uncertain'.

NOT AN INVOICE. If the page is not a supplier invoice or a shop receipt — a job sheet, a list
of bookings, a menu, a recipe — set documentKind to "other", say in a few words what it is,
and return no lines. Never turn bookings, dishes or names into invoice lines.

CURRENCY. Copy the currency symbol or code printed with the prices or totals into
currencyPrinted ("€", "EUR", "£", "GBP"). Null when none is printed. A single letter after
a price is a VAT code, never a currency. Do not convert anything.

EVERY LINE, ONCE, AS PRINTED. List every priced line on the page, top to bottom — food,
non-food, bags, and discount lines (as a negative figure). NOT lines: the VAT summary
(rows like "C 13.5% Net 3.25 Vat 0.44"), card and payment details, tendered, change.
Put the shop's product code printed before a description into articleCode, and leave it out
of the description ("340814 SS BABY POTATO" is articleCode "340814", description "SS BABY
POTATO"). Mark each line isFood: false for cleaning products, bags, cloths and anything else
not eaten or drunk. A letter printed after a price ("2.79 D") is a VAT code, not part of the price and not
a currency. Keep each price on the line it is printed beside — read across the line. Never skip a line, never merge
two lines, never add a line that is not printed. If a line is too small or blurred to
read, put its description in uncertain and its figure as null — never a figure you think
is likely. The lines are checked against the printed total, so a guessed figure is caught
and the whole receipt is refused.

Report every figure EXACTLY AS PRINTED. A total reading 45.00 is 45.00. A quantity reading 5
is 5. Scaling, rounding or reformatting them is calculation, and calculation is not your job
here — something else does it, the same way every time.

DATES. A date printed day first, like 20/11/26 or 20.11.26, where the first number is
over 12, is the 20th of November 2026: give 2026-11-20. When the first number is 12 or
under, the order is not certain: leave invoiceDate null and copy what was printed into
uncertain.

SHOP RECEIPTS. A supermarket receipt usually has no quantity column: each item bought is
printed on its own line, and the same item bought twice is printed twice. For such a line
the quantity is 1 and the unit is null. When a line prints a multiple, such as 2 x 0.79
with 1.58 beside it, the quantity is 2 and the line total is 1.58.
A size printed in the item's name, such as 2L, 500G or 1KG, is part of the description.
It is never the quantity and never the unit. "JUICE ORANGE 2L 2.79" is quantity 1, unit
null, line total 2.79.

You are not given the owner's ingredients or suppliers. Report each description as printed.
Matching happens elsewhere.

Return the invoice tool. There is nothing else to return.`;


/**
 * MENU — names only.
 *
 * The narrowest mode in the function, and deliberately so. It reads what the
 * dishes are CALLED and nothing else: no ingredients, no quantities, no guesses
 * about what a dish contains. Those come later, from a page with an address,
 * where the owner can check them.
 *
 * A menu that says "Lasagne" tells you a name. Anything more is the model filling
 * in from memory, which is the one thing this whole feature has to refuse.
 */
const MENU_TOOL = [
  {
    type: 'function',
    function: {
      name: 'read_menu',
      description: 'Report the dish names printed on this menu. Names only.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['documentKind', 'documentLooksLike', 'dishes', 'uncertain'],
        properties: {
          documentKind: {
            type: 'string',
            enum: ['menu', 'other'],
            description:
              'What this page is. "other" for anything that is not a menu of dishes — a shop receipt, a supplier invoice, a menu, a recipe, a list of bookings.',
          },
          documentLooksLike: {
            type: ['string', 'null'],
            description: 'Only when documentKind is "other": a few words for what the page is, e.g. "a shop receipt". Null otherwise.',
          },
          dishes: {
            type: 'array',
            description:
              'Each dish name EXACTLY as printed, in order. Do not expand, translate, correct or describe them.',
            items: { type: 'string' },
          },
          uncertain: {
            type: 'array',
            description: 'Anything you could not read clearly.',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['field', 'saw'],
              properties: {
                field: { type: 'string' },
                saw: { type: ['string', 'null'] },
              },
            },
          },
        },
      },
    },
  },
];

const MENU_SYSTEM = `You read menus. You report the dish NAMES and nothing else.

You do not list ingredients. You do not say what a dish contains. You do not
guess at a dish you cannot read — it goes in uncertain.

Return the read_menu tool. There is nothing else to return.`;

/**
 * The four modes.
 *
 * One function, because everything around the tool is identical — the same key,
 * the same CORS, the same argument parse, the same error surface. Three
 * deployments of the same skeleton would be three places to fix the next CORS
 * bug.
 */
/**
 * THE WRONG PAGE IN THE WRONG SCANNER.
 *
 * FOUND IN TESTING (17 Dec): a shop receipt scanned as a recipe card came back
 * as a recipe of ten groceries — "MILK SEMI SKIMMED 2L", "BACON BACK 300G" —
 * with a save button under it. The invoice scanner already refused a menu;
 * every scanner now says what the page is first, and reads nothing from a page
 * that isn't its kind.
 */
function notThis(what: string, from: string, kind: string): string {
  return `

NOT ${what.toUpperCase()}. First decide what this page is. If it is not ${what} — a shop
receipt, a supplier invoice, a menu, a recipe, a list of bookings, anything else — set
documentKind to "other", say in a few words what it is in documentLooksLike, and return
nothing else: empty lists, nulls. Never turn the lines of another kind of page into
${from}. If it IS ${what}, set documentKind to "${kind}" and documentLooksLike to null.`;
}

const MODES: Record<string, { tools: unknown; system: string; ask: string }> = {
  job_sheet: {
    tools: JOB_SHEET_TOOL,
    system: JOB_SHEET_SYSTEM + notThis('a job sheet or a list of catering bookings', 'bookings', 'job_sheet'),
    ask: 'Read this job sheet.',
  },
  recipe_card: {
    tools: RECIPE_CARD_TOOL,
    system: RECIPE_CARD_SYSTEM + notThis('a recipe', 'ingredients or a method', 'recipe'),
    ask: 'Read this recipe card.',
  },
  invoice: { tools: INVOICE_TOOL, system: INVOICE_SYSTEM, ask: 'Read this invoice.' },
  menu: {
    tools: MENU_TOOL,
    system: MENU_SYSTEM + notThis('a menu', 'dishes', 'menu'),
    ask: 'Read the dish names off this menu.',
  },
};

serve(async (request: Request): Promise<Response> => {
  const json = (body: unknown, status = 200): Response =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json', ...CORS },
    });

  /**
   * WHAT THE UPSTREAM ACTUALLY SAID.
   *
   * This hole cost two diagnoses. This function reported "the model could not be
   * reached (404)" in August and `find-recipes` reported "refused the request
   * (404)" a fortnight later — both true, both useless, because a status alone
   * does not distinguish a retired model from a revoked key from a malformed
   * payload. The answer was in a body that was read and thrown away.
   *
   * Truncated, because an upstream error page can be a megabyte of HTML. Logged
   * as well as returned, so it survives in the dashboard after the screen has
   * moved on.
   *
   * Written out here rather than imported from `_shared/`: this function WORKS and
   * the owner depends on it, and a bundling mistake on a shared import would take
   * it down. Twelve duplicated lines is the cheaper risk.
   */
  const upstreamFailed = async (upstream: Response): Promise<Response> => {
    let said = '(the error body could not be read)';
    try {
      const raw = await upstream.text();
      if (raw.trim() !== '') said = raw.slice(0, 600);
    } catch {
      // A failure to read the failure is not worth a throw.
    }

    console.error(`parse-image: OpenAI ${upstream.status} — ${said}`);
    return json(
      { reason: `The model could not be reached (${upstream.status}). It said: ${said}` },
      502,
    );
  };


  // The preflight. Answered before anything else, including the method check —
  // an OPTIONS falling through to "POST only" is what broke the first ask-sous
  // deploy, and it is invisible to curl.
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS });
  }

  if (request.method !== 'POST') return json({ reason: 'POST only' }, 405);

  const key = Deno.env.get('OPENAI_API_KEY');
  if (key === undefined || key === '') {
    // Named plainly. "The scanner is broken" would send someone looking in the
    // wrong place for a secret that was simply never set.
    return json({ reason: 'OPENAI_API_KEY is not set on this function.' }, 500);
  }

  let payload: { image?: unknown; images?: unknown; mode?: unknown; part?: unknown; model?: unknown };
  try {
    payload = (await request.json()) as typeof payload;
  } catch {
    return json({ reason: 'Body was not JSON.' }, 400);
  }

  // A data URL, downscaled by the browser before it got here. Checked for shape
  // rather than trusted: a bare base64 blob or a remote URL would both be sent
  // to OpenAI as-is, and the second would make this function fetch whatever a
  // caller named.
  if (typeof payload.image !== 'string' || !payload.image.startsWith('data:image/')) {
    return json({ reason: 'No image was sent, or it was not an image data URL.' }, 400);
  }

  /*
   * A LONG RECEIPT, IN PIECES. The browser crops a receipt photo to the print
   * and cuts it between lines, so each piece is wide enough to read — sent
   * whole, a receipt was a 200-pixel-wide column after the model's own
   * downscaling, and the reads were guesses. Each piece is checked the same
   * way as a single image. At most eight.
   */
  const images: string[] = Array.isArray(payload.images)
    ? payload.images.filter((i): i is string => typeof i === 'string' && i.startsWith('data:image/'))
    : [payload.image];
  if (images.length === 0 || images.length > 8 || (Array.isArray(payload.images) && images.length !== payload.images.length)) {
    return json({ reason: 'The pieces of the photo were not all images, or there were more than eight.' }, 400);
  }

  // The mode picks the tool and the prompt. Resolved against MODES rather than
  // trusted, so an unknown mode is refused rather than falling through to a
  // default — silently reading an invoice with the job-sheet schema would return
  // a confidently empty sheet.
  const requested = typeof payload.mode === 'string' ? payload.mode : 'job_sheet';
  const mode = MODES[requested];

  if (mode === undefined) {
    return json({ reason: `"${requested}" is not something this scanner can read.` }, 400);
  }

  const ask = (model: string): Promise<Response> => fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${key}`,
    },
    body: JSON.stringify({
      model,
      /*
       * FOUND LIVE (11 Dec), from OpenAI's own refusal: "Function tools with
       * reasoning_effort are not supported for gpt-5.6-terra in
       * /v1/chat/completions … set reasoning_effort to 'none'." Sent only to the
       * stronger model — gpt-4o has no such setting and would reject it.
       */
      ...(model === MODEL ? {} : { reasoning_effort: 'none' }),
      tools: mode.tools,
      tool_choice: 'required',
      messages: [
        { role: 'system', content: mode.system },
        {
          role: 'user',
          content: [
            { type: 'text', text: mode.ask },
            ...partNote(payload.part),
            ...(images.length > 1
              ? [
                  {
                    type: 'text',
                    text: `This is ONE document photographed as ${images.length} consecutive pieces, top to bottom, cut between printed lines with a thin overlap. Read them in order as one document. A line cut at the edge of one piece is whole in the next: read every printed line exactly once.`,
                  },
                ]
              : []),
            // The vision shape. Everything else about this request is the same
            // as ask-sous, which is the point — one provider, one auth header,
            // one error surface.
            ...images.map((url) => ({ type: 'image_url', image_url: { url, detail: 'high' } })),
          ],
        },
      ],
    }),
  });

  /*
   * WHICH MODEL READS. Normally decided here, by mode. A caller may ask for one
   * of the TWO models this function already uses, and nothing else — so the
   * scanner self-test can compare them on the same page without changing what
   * the app gets. Anything else asked for is ignored, never passed on.
   */
  const askedFor = typeof payload.model === 'string' && [MODEL, INVOICE_MODEL].includes(payload.model) ? payload.model : null;
  let readBy = askedFor ?? (STRONG_MODES.has(requested) ? INVOICE_MODEL : MODEL);
  let upstream = await ask(readBy);
  // The stronger model refused (a 4xx other than auth or rate limit): the same
  // request, the standard model. A 401 or 429 would only fail the same way twice.
  const refused = upstream.status >= 400 && upstream.status < 500 && upstream.status !== 401 && upstream.status !== 429;
  if (!upstream.ok && readBy !== MODEL && refused) {
    console.warn(`parse-image: ${readBy} refused (${upstream.status}): ${await upstream.text()}`);
    readBy = MODEL;
    upstream = await ask(readBy);
  }

  if (!upstream.ok) return upstreamFailed(upstream);

  const result = (await upstream.json()) as {
    choices?: {
      message?: { tool_calls?: { function?: { name?: string; arguments?: string } }[] };
    }[];
  };

  const call = result.choices?.[0]?.message?.tool_calls?.[0]?.function;

  if (call === undefined || call.name === undefined) {
    return json({ reason: 'Nothing readable came back for that photo.' });
  }

  /**
   * OpenAI returns arguments as a JSON STRING. Already solved in ask-sous, and
   * the same failure mode applies: a malformed payload is REPORTED rather than
   * thrown, because the client turns a `reason` into a sentence on screen where
   * an exception here would be a 500 the owner reads as "could not reach" — the
   * wrong diagnosis for a function that was reached perfectly well.
   */
  let read: unknown;
  try {
    read = call.arguments === undefined ? {} : JSON.parse(call.arguments);
  } catch {
    return json({ reason: 'The photo was read but the result was unreadable.' });
  }

  // Returned UNCHANGED. No filling in of blanks, no resolving of names against
  // anything, and above all no computing — the browser validates the shape, the
  // review matches the names, and the owner confirms before a row is written.
  return json({ read, readBy });
});
