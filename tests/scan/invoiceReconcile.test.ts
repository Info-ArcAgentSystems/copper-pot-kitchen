/**
 * The lines must add up to the receipt's own total, or nothing is used.
 *
 * Built from a REAL receipt: Aldi, Dundalk, 20/11/26, 69 items, EUR 136.39.
 * Scanned twice from a WhatsApp copy, it came back as two different confident
 * lists, neither of them the receipt. Read correctly, its 69 lines sum to the
 * printed total to the cent.
 */
import { describe, expect, it } from 'vitest';
import { mergeInvoicePages, reconcileReason, type InvoiceRead } from '../../src/scan/invoice';

const line = (description: string, euro: number) => ({
  description,
  quantity: 1,
  unit: null,
  lineTotalCents: Math.round(euro * 100),
});
const times = (n: number, description: string, euro: number) =>
  Array.from({ length: n }, () => line(description, euro));

/** The receipt, as printed, top to bottom. */
const ALDI_LINES = [
  ...times(4, 'JUICE ORANGE FC 2L', 2.79),
  ...times(2, 'NAAN BREAD G&C', 0.79),
  ...times(3, 'SS BABY POTATO', 1.49),
  line('ROOSTER 5KG', 7.49),
  ...times(2, 'HAM FILLET LARGE', 9.99),
  ...times(2, 'CHERRY TOMATOES', 0.99),
  ...times(2, 'SAUSAGES JUMBO', 1.49),
  ...times(3, 'MINCE BEEF 18% FAT', 5.89),
  ...times(4, 'SAUSAGES JUMBO', 1.49),
  ...times(2, 'BABY CARROTS', 0.99),
  ...times(2, 'BASMATI RICE 1KG', 1.59),
  ...times(2, 'BLACK PUDDING 300G', 0.99),
  ...times(2, 'PUDDING WHITE', 0.99),
  line('SPONGE SCOURERS', 0.75),
  ...times(2, 'NAAN BREAD G&C', 0.79),
  line('ANTI-BAC WUL 500ML', 0.89),
  ...times(7, 'POTATO WEDGES 750G', 0.89),
  ...times(3, 'BUNS SEEDED 6PK', 0.99),
  line('BREAD WHITE SLICED', 0.85),
  line('CURRYSAUCE TUB250G', 2.19),
  line('RSS KETCHUP', 0.99),
  ...times(3, 'CURRYSAUCE TUB250G', 2.19),
  line('CLOTHS ALL PURPOSE', 0.75),
  ...times(3, 'MUSHROOM 433G', 1.49),
  ...times(2, 'CHERRY TOMATOES', 0.99),
  ...times(4, 'BABY CARROTS', 0.99),
  ...times(3, 'BOLOGNESE SAUCE', 0.89),
  line('PASTRIES FROZEN', 3.69),
  line('GARLIC', 0.49),
  line('BLUEBERRIES 500G', 5.99),
  line('STRAWBERRY 400G', 4.49),
  line('RASPBERRIES 125G', 2.49),
];

const receipt = (over: Partial<InvoiceRead>): InvoiceRead => ({
  supplier: 'Aldi Stores (Ireland) Ltd',
  invoiceDate: null,
  foreignCurrency: null,
  lines: ALDI_LINES,
  uncertain: [],
  printedTotalsCents: [13639, 13639],
  ...over,
});

describe('reconcileReason — the real Aldi receipt', () => {
  it('a correct reading: 69 lines that sum to the printed €136.39 passes', () => {
    expect(ALDI_LINES).toHaveLength(69);
    expect(reconcileReason(receipt({}))).toBeNull();
  });

  it('ONE misread price (ham €3.99 for €9.99) refuses the whole read', () => {
    const lines = ALDI_LINES.map((l, i) => (i === 10 ? { ...l, lineTotalCents: 399 } : l));
    expect(reconcileReason(receipt({ lines }))).toContain('add up to €130.39, but the receipt’s total is €136.39');
  });

  it('a made-up line ("SALSA") is refused', () => {
    expect(reconcileReason(receipt({ lines: [...ALDI_LINES, line('SALSA', 1.49)] }))).toContain('€137.88');
  });

  it('a skipped line is refused', () => {
    expect(reconcileReason(receipt({ lines: ALDI_LINES.slice(1) }))).toContain('€133.60');
  });

  it('a line with no price read is refused — the sum cannot be checked', () => {
    const lines = ALDI_LINES.map((l, i) => (i === 0 ? { ...l, lineTotalCents: null } : l));
    expect(reconcileReason(receipt({ lines }))).toContain('1 line had no price read');
  });

  it('no total read is refused — an unchecked reading is not used', () => {
    expect(reconcileReason(receipt({ printedTotalsCents: [] }))).toContain('No total was read');
  });

  it('a supplier invoice: the lines may match the NET total rather than the gross', () => {
    const lines = [line('Flour 25kg', 30), line('Butter 10kg', 70)];
    expect(reconcileReason(receipt({ lines, printedTotalsCents: [10000, 12300] }))).toBeNull();
  });

  it('a foreign receipt is checked too, in its own currency', () => {
    const lines = [
      { description: 'Butter', quantity: 1, unit: null, lineTotalCents: null, printedForeign: '£2.45', foreignCheckCents: 245 },
      { description: 'Eggs', quantity: 1, unit: null, lineTotalCents: null, printedForeign: '£3.10', foreignCheckCents: 310 },
    ];
    expect(reconcileReason(receipt({ foreignCurrency: '£', lines, printedTotalsCents: [555] }))).toBeNull();
    expect(reconcileReason(receipt({ foreignCurrency: '£', lines, printedTotalsCents: [600] }))).toContain(
      'add up to £5.55, but the receipt’s total is £6.00',
    );
    expect(reconcileReason(receipt({ foreignCurrency: '£', lines, printedTotalsCents: [] }))).toContain('No total was read');
  });

  it('a PDF read page by page is checked as one receipt', () => {
    const merged = mergeInvoicePages([
      receipt({ lines: ALDI_LINES.slice(0, 40), printedTotalsCents: [] }),
      receipt({ lines: ALDI_LINES.slice(40) }),
    ]);
    expect(reconcileReason(merged)).toBeNull();
  });
});

describe('the printed totals are read off the reply', () => {
  it('turns each printed total into cents, quoted or not', async () => {
    const { validateInvoice } = await import('../../src/scan/parseImage');
    const out = validateInvoice({
      read: {
        supplier: 'Aldi', invoiceDate: null, uncertain: [],
        totalsPrinted: [{ label: 'Goods', amount: 136.39 }, { label: 'Total', amount: '136.39' }],
        lines: [{ description: 'Garlic', quantity: 1, unit: null, lineTotalPrinted: 0.49 }],
      },
    });
    expect(out.kind === 'read' && out.read.printedTotalsCents).toEqual([13639, 13639]);
  });
});

describe('a long receipt goes to the scanner as pieces, in order', () => {
  it('sends `images` top to bottom, and the first as `image` for an older function', async () => {
    const { parseInvoice } = await import('../../src/scan/parseImage');
    let body: Record<string, unknown> = {};
    await parseInvoice(['data:image/jpeg;base64,A', 'data:image/jpeg;base64,B'], {
      url: 'x',
      token: 't',
      send: async (_u, init) => {
        body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return new Response(JSON.stringify({ read: { supplier: null, invoiceDate: null, lines: [], uncertain: [] } }));
      },
    });
    expect(body['images']).toEqual(['data:image/jpeg;base64,A', 'data:image/jpeg;base64,B']);
    expect(body['image']).toBe('data:image/jpeg;base64,A');
    expect(body['mode']).toBe('invoice');
  });
});

describe('the printed item count — a second check', () => {
  it('passes the real receipt: 69 lines, "69 Items"', () => {
    expect(reconcileReason(receipt({ printedItemCount: 69 }))).toBeNull();
  });

  it('refuses two misreads that cancel out in the total but not in the count', () => {
    // A line dropped and another doubled in price: the sum still matches.
    const lines = ALDI_LINES.slice(1).map((l, i) => (i === 0 ? { ...l, lineTotalCents: 279 * 2 } : l));
    const r = receipt({ lines, printedItemCount: 69 });
    expect(reconcileReason(r)).toContain('they make 68 items and the receipt says 69');
  });

  it('is skipped for a weighed line — the shop counts loose carrots as one item', () => {
    const lines = [{ ...line('Carrots loose', 1.2), quantity: 0.85, unit: 'kg' }];
    expect(reconcileReason(receipt({ lines, printedTotalsCents: [120], printedItemCount: 1 }))).toBeNull();
  });
});

describe('readUntilItAddsUp — read again until a reading passes', async () => {
  const { readUntilItAddsUp } = await import('../../src/scan/invoiceRetry');
  const good = { kind: 'read' as const, read: receipt({}) };
  const short = { kind: 'read' as const, read: receipt({ lines: ALDI_LINES.slice(1) }) };

  it('keeps the first reading that adds up, and says which try it was', async () => {
    const replies = [short, good];
    const retries: number[] = [];
    const out = await readUntilItAddsUp(async () => replies.shift()!, 3, (n) => retries.push(n));
    expect(out.kind === 'read' && out.tries).toBe(2);
    expect(retries).toEqual([2]);
  });

  it('uses no failed reading — three that don’t add up are refused', async () => {
    let calls = 0;
    const out = await readUntilItAddsUp(async () => {
      calls += 1;
      return short;
    }, 3);
    expect(calls).toBe(3);
    expect(out.kind === 'refused' && out.reason).toContain('Read 3 times, and no reading added up');
  });

  it('does not re-read a scanner failure or a page that is not an invoice', async () => {
    let calls = 0;
    const out = await readUntilItAddsUp(async () => {
      calls += 1;
      return { kind: 'unresolved', reason: 'OPENAI_API_KEY is not set' };
    }, 3);
    expect(calls).toBe(1);
    expect(out).toEqual({ kind: 'refused', reason: 'OPENAI_API_KEY is not set' });

    calls = 0;
    const notOne = await readUntilItAddsUp(async () => {
      calls += 1;
      return { kind: 'read', read: receipt({ notAnInvoice: 'a job sheet' }) };
    }, 3);
    expect(calls).toBe(1);
    expect(notOne.kind).toBe('refused');
  });
});

describe('a piece read on its own says which piece it is', () => {
  it('sends `part` with the single image', async () => {
    const { parseInvoice } = await import('../../src/scan/parseImage');
    let body: Record<string, unknown> = {};
    await parseInvoice('data:image/jpeg;base64,C', {
      url: 'x',
      token: 't',
      send: async (_u, init) => {
        body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return new Response(JSON.stringify({ read: { supplier: null, invoiceDate: null, lines: [], uncertain: [] } }));
      },
    }, { index: 3, of: 7 });
    expect(body).toEqual({ image: 'data:image/jpeg;base64,C', mode: 'invoice', part: { index: 3, of: 7 } });
  });
});


describe('found live on the Aldi receipt, 11 Dec', async () => {
  const { foreignCurrencyOf, validateInvoice } = await import('../../src/scan/parseImage');

  it('a VAT code letter is not a currency — "E", "D", "C" are euro receipts', () => {
    for (const code of ['E', 'D', 'C', 'e', 'EUR', '€']) expect(foreignCurrencyOf(code, [])).toBeNull();
    for (const real of ['£', 'GBP', 'STG', '$', 'USD']) expect(foreignCurrencyOf(real, [])).toBe(real);
  });

  it('the VAT summary rows are not items', () => {
    const out = validateInvoice({
      read: {
        supplier: 'Aldi', invoiceDate: null, uncertain: [], currencyPrinted: 'E',
        totalsPrinted: [{ label: 'Total', amount: 3.18 }],
        lines: [
          { description: 'GARLIC', quantity: 1, unit: null, lineTotalPrinted: 0.49 },
          { description: 'RASPBERRIES 125G', quantity: 1, unit: null, lineTotalPrinted: 2.49 },
          { description: 'C 13.5% Net', quantity: null, unit: null, lineTotalPrinted: 3.25 },
          { description: 'D 23.0% Net', quantity: null, unit: null, lineTotalPrinted: 11.02 },
          { description: 'E 00.0% Net', quantity: null, unit: null, lineTotalPrinted: 119.15 },
        ],
      },
    });
    if (out.kind !== 'read') throw new Error('expected a read');
    expect(out.read.foreignCurrency).toBeNull();
    expect(out.read.lines.map((l) => l.description)).toEqual(['GARLIC', 'RASPBERRIES 125G']);
  });

  it('the live read — prices slipped a line around Pudding White — is refused', () => {
    const lines = ALDI_LINES.map((l) =>
      l.description === 'SPONGE SCOURERS' ? { ...l, lineTotalCents: 79 } : l,
    ).map((l, i, all) =>
      l.description === 'PUDDING WHITE' && all[i + 1]?.description === 'SPONGE SCOURERS'
        ? { ...l, lineTotalCents: 75 }
        : l,
    );
    expect(reconcileReason(receipt({ lines }))).toContain('€136.19');
  });
});

describe('close the gap — the live Aldi read, fixed against the paper', async () => {
  const { canCloseGap, gapOf, lookTwice, withLine, withLinePrice, withoutLine } = await import('../../src/scan/invoiceGap');
  const { readUntilItAddsUp } = await import('../../src/scan/invoiceRetry');

  // The read from 11 Dec: Pudding White 0.99 + 0.75, Sponge Scourers 0.79.
  const slipped = ALDI_LINES.map((l) => (l.description === 'SPONGE SCOURERS' ? { ...l, lineTotalCents: 79 } : l));
  const secondPudding = slipped.findIndex((l, i, all) => l.description === 'PUDDING WHITE' && all[i + 1]?.description === 'SPONGE SCOURERS');
  const sponge = slipped.findIndex((l) => l.description === 'SPONGE SCOURERS');
  const live = receipt({ lines: slipped.map((l, i) => (i === secondPudding ? { ...l, lineTotalCents: 75 } : l)) });

  it('states the gap: €0.20 short, not adding up', () => {
    const g = gapOf(live);
    expect(g.sumCents).toBe(13619);
    expect(g.shortByCents).toBe(20);
    expect(g.addsUp).toBe(false);
  });

  it('points at the same item read at two prices — and only those', () => {
    const flagged = [...lookTwice(live)].map((i) => live.lines[i]?.description);
    expect(new Set(flagged)).toEqual(new Set(['PUDDING WHITE']));
  });

  it('his two corrections from the receipt make it add up, item count and all', () => {
    const fixed = withLinePrice(withLinePrice(live, secondPudding, 99), sponge, 75);
    expect(gapOf(receipt({ ...fixed, printedItemCount: 69 })).addsUp).toBe(true);
  });

  it('a fudge that matches the total but not the receipt’s item count still fails', () => {
    const fudged = withLine(live, 'MISC', 20);
    expect(gapOf({ ...fudged, printedItemCount: 69 }).addsUp).toBe(false);
  });

  it('removing a line read twice, and adding a missed one, both work', () => {
    const doubled = receipt({ lines: [...ALDI_LINES, line('GARLIC', 0.49)] });
    expect(gapOf(withoutLine(doubled, ALDI_LINES.length)).addsUp).toBe(true);
    const missed = receipt({ lines: ALDI_LINES.slice(0, -1) });
    expect(gapOf(withLine(missed, 'RASPBERRIES 125G', 249)).addsUp).toBe(true);
  });

  it('is offered only for a euro reading with a printed total to fix it TO', () => {
    expect(canCloseGap(live)).toBe(true);
    expect(canCloseGap(receipt({ printedTotalsCents: [] }))).toBe(false);
    expect(canCloseGap(receipt({ foreignCurrency: '£' }))).toBe(false);
  });

  it('three reads that don’t add up hand back the last one to fix', async () => {
    const out = await readUntilItAddsUp(async () => ({ kind: 'read', read: live }), 3);
    expect(out.kind === 'refused' && out.closest).toBe(live);
  });

  it('a page that is not an invoice is NOT handed back to fix', async () => {
    const out = await readUntilItAddsUp(async () => ({ kind: 'read', read: receipt({ notAnInvoice: 'a job sheet' }) }), 3);
    expect(out.kind === 'refused' && out.closest).toBeUndefined();
  });
});

describe('found live 11 Dec, 21:17 — one piece claimed £ on a EUR receipt', async () => {
  const { validateInvoice } = await import('../../src/scan/parseImage');
  const piece = (currencyPrinted: string | null, lines: [string, number][], totals: number[] = []) => {
    const out = validateInvoice({
      readBy: 'gpt-5.6-terra',
      read: {
        supplier: null, invoiceDate: null, uncertain: [], currencyPrinted,
        totalsPrinted: totals.map((amount) => ({ label: 'Total', amount })),
        lines: lines.map(([description, p]) => ({ description, quantity: 1, unit: null, lineTotalPrinted: p })),
      },
    });
    if (out.kind !== 'read') throw new Error('expected a read');
    return out.read;
  };

  it('a piece that prints EUR settles it: euro, every line priced, the total check applies', () => {
    const merged = mergeInvoicePages([
      piece('EUR', [['JUICE ORANGE FC 2L', 2.79]]),
      piece('£', [['GARLIC', 0.49]]),
      piece(null, [['RASPBERRIES 125G', 2.49]], [5.77]),
    ]);
    expect(merged.foreignCurrency).toBeNull();
    expect(merged.lines.map((l) => l.lineTotalCents)).toEqual([279, 49, 249]);
    expect(reconcileReason(merged)).toBeNull();
    expect(merged.readBy).toBe('gpt-5.6-terra');
  });

  it('a receipt with £ and no EUR anywhere is still foreign', () => {
    const merged = mergeInvoicePages([piece('£', [['Butter', 2.45]], [2.45]), piece(null, [['Eggs', 3.1]])]);
    expect(merged.foreignCurrency).toBe('£');
  });
});

describe('a misread copy of the total does not count — found live 11 Dec, 21:24', async () => {
  const { gapOf } = await import('../../src/scan/invoiceGap');
  const { trustedTotals } = await import('../../src/scan/invoice');
  const fourAndOne = [13639, 13639, 13609, 13639, 13639];

  it('the figure read most often is the total', () => {
    expect(trustedTotals(fourAndOne)).toEqual([13639]);
    expect(trustedTotals([10000, 12300])).toEqual([10000, 12300]); // net + gross, once each
  });

  it('lines that sum to the MISREAD total are refused', () => {
    const lines = ALDI_LINES.map((l, i) => (i === 0 ? { ...l, lineTotalCents: 249 } : l)); // 136.09
    expect(reconcileReason(receipt({ lines, printedTotalsCents: fourAndOne }))).toContain('€136.09, but the receipt’s total is €136.39');
  });

  it('the gap is stated against the real total: €0.20 short, not €0.10 over', () => {
    const lines = ALDI_LINES.map((l) => (l.description === 'SPONGE SCOURERS' ? { ...l, lineTotalCents: 55 } : l));
    expect(gapOf(receipt({ lines, printedTotalsCents: fourAndOne })).shortByCents).toBe(20);
  });
});

describe('the shop’s article code is not part of the name — found live 11 Dec, 21:37', async () => {
  const { withoutArticleCode, validateInvoice } = await import('../../src/scan/parseImage');

  it('takes off a leading product code, and nothing else', () => {
    expect(withoutArticleCode('340814 SS BABY POTATO')).toBe('SS BABY POTATO');
    expect(withoutArticleCode('262344 BASMATI RICE 1KG')).toBe('BASMATI RICE 1KG');
    expect(withoutArticleCode('SS BABY POTATO')).toBe('SS BABY POTATO');
    expect(withoutArticleCode('7UP 2L')).toBe('7UP 2L');
    expect(withoutArticleCode('2 X CHICKEN')).toBe('2 X CHICKEN');
    expect(withoutArticleCode('123456')).toBe('123456');
  });

  it('one item read with and without its code groups as ONE item', () => {
    const out = validateInvoice({
      read: {
        supplier: 'Aldi', invoiceDate: null, uncertain: [], totalsPrinted: [{ label: 'Total', amount: 4.47 }],
        lines: [
          { description: 'SS BABY POTATO', quantity: 1, unit: null, lineTotalPrinted: 1.49 },
          { description: 'SS BABY POTATO', quantity: 1, unit: null, lineTotalPrinted: 1.49 },
          { description: '340814 SS BABY POTATO', quantity: 1, unit: null, lineTotalPrinted: 1.49 },
        ],
      },
    });
    expect(out.kind === 'read' && new Set(out.read.lines.map((l) => l.description))).toEqual(new Set(['SS BABY POTATO']));
  });
});

describe('the total itself misread — found live 11 Dec, 21:40', async () => {
  const { gapOf, withTotal } = await import('../../src/scan/invoiceGap');

  it('every line right, total read as €136.89: his typed €136.39 makes it add up', () => {
    const read = receipt({ printedTotalsCents: [13689, 13689, 13689], printedItemCount: 69 });
    expect(gapOf(read).addsUp).toBe(false);
    expect(gapOf(withTotal(read, 13639)).addsUp).toBe(true);
  });

  it('typing the lines’ sum as the total does not pass a reading that misses an item', () => {
    const short = receipt({ lines: ALDI_LINES.slice(1), printedItemCount: 69 });
    expect(gapOf(withTotal(short, 13360)).addsUp).toBe(false); // sums, but 68 items ≠ 69
  });
});
