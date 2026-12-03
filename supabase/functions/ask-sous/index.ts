/**
 * ask-sous — turn a question into a tool call. Nothing else.
 *
 * DENO, not the browser bundle. That is the point: `OPENAI_API_KEY` is a Supabase
 * function secret read here at runtime, so it never enters the client build. It
 * must NEVER be renamed with a `VITE_` prefix — Vite inlines those into the
 * bundle, and the key would ship to every visitor. The same trap caught the
 * integration credentials in August; there it leaked a test password, here it
 * would leak a billable API key.
 *
 * THIS FUNCTION DOES NO ARITHMETIC AND IMPORTS NO ENGINE CODE (Rule 2).
 *
 * It returns the model's chosen tool and arguments. Every number the owner
 * eventually sees is computed afterwards, in the browser, by the engine. There is
 * deliberately no path here that could produce a figure — not even a helpful one —
 * because a figure originating in this file is precisely what Rule 2 forbids.
 *
 * `tool_choice: 'required'` forces a tool call. The model cannot answer in prose,
 * which is what keeps Ask Sous a typed tool layer rather than a chat box (Rule 3).
 *
 * THE PROVIDER IS A DETAIL. This file talks to OpenAI; it used to talk to
 * Anthropic. Nothing outside it changed, because the model returns an INTENT and
 * never touches data — the contract the client parses is `{tool, args}` or
 * `{reason}`, and that is what this returns either way.
 *
 * NOT DEPLOYED BY CLAUDE. Deploy with:
 *   npm run supabase:secrets -- OPENAI_API_KEY=sk-...
 *   npm run supabase:deploy:sous
 * Both carry --project-ref vhzpwdzrlrcfhxrjawym. See ARCHITECTURE.md: this
 * machine has another project linked, and a bare CLI command goes to that one.
 */

// @ts-expect-error — Deno's remote import, resolved at deploy time, not by tsc.
import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';

declare const Deno: { env: { get(key: string): string | undefined } };

/**
 * Confirm this on the first deploy — model availability differs by account, and
 * a name this account cannot reach returns 404 from OpenAI, which surfaces as
 * "The model could not be reached (404)".
 */
const MODEL = 'gpt-4o';

/**
 * CORS, and why every response carries it.
 *
 * The browser sends a preflight OPTIONS before the POST, because the request has
 * `authorization` and a JSON content-type. Without these headers the preflight
 * fails, `fetch` REJECTS rather than returning a status, and the client's catch
 * reports "could not reach Sous" — which is what the first deploy did.
 *
 * They go on the error paths too. A 500 with no allow-origin is exactly as
 * invisible to the browser as the 405 was, so a genuine failure would present as
 * the same misleading "could not reach" instead of the real reason.
 *
 * Invisible to curl, which does not enforce CORS. That is why it shipped.
 */
const CORS: Record<string, string> = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
  'access-control-allow-methods': 'POST, OPTIONS',
};

/** The tool schema, in OpenAI's shape: name and description nested under `function`. */
const TOOLS = [
  {
    type: 'function',
    function: {
      name: 'how_much_ingredient',
      description:
        "How much of ONE ingredient is needed. Use for 'how much X do I need', 'how many X', 'do I have enough X', 'have I got enough X'. Dates are OPTIONAL — if the owner named none, omit from and to and it answers for the default window. Never ask him for dates.",
      parameters: {
        type: 'object',
        properties: {
          // Described, because this copy of the schema is what the model
          // actually reads — the registry's own property descriptions never
          // reach it. Without this, "use those ids" in the prompt reads as
          // covering ingredients too.
          ingredient: {
            type: 'string',
            description:
              'The ingredient NAME, as the owner said it. Not an id. Match it to a name in the context if you can, otherwise pass his words through unchanged.',
          },
          from: { type: 'string', description: 'Optional first date, YYYY-MM-DD' },
          to: { type: 'string', description: 'Optional last date, YYYY-MM-DD' },
        },
        required: ['ingredient'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'clarify',
      description:
        'Ask the owner a question when you cannot tell which job or which ingredient is meant — a name matching several things. Use this rather than guessing. Also use it when the question is not about this kitchen at all. NOT for missing dates: a tool with optional dates defaults to a forward window instead of asking.',
      parameters: {
        type: 'object',
        properties: { question: { type: 'string' } },
        required: ['question'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'shopping_for_range',
      description: 'What still needs buying between two dates.',
      parameters: {
        type: 'object',
        properties: { from: { type: 'string' }, to: { type: 'string' } },
        required: ['from', 'to'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'prep_for_range',
      description: 'What to make on which day between two dates.',
      parameters: {
        type: 'object',
        properties: { from: { type: 'string' }, to: { type: 'string' } },
        required: ['from', 'to'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'packing_for_job',
      description: 'The food and equipment to pack for one job.',
      parameters: {
        type: 'object',
        properties: { jobId: { type: 'string' } },
        required: ['jobId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'money_for_range',
      description: 'Revenue, food cost and margin between two dates.',
      parameters: {
        type: 'object',
        properties: { from: { type: 'string' }, to: { type: 'string' } },
        required: ['from', 'to'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'job_details',
      description: 'Everything about one job, and whether it is ready.',
      parameters: {
        type: 'object',
        properties: { jobId: { type: 'string' } },
        required: ['jobId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'problems_with_jobs',
      description:
        'Anomalies and unresolved items — jobs missing a guest count, a menu, an address, or with a dietary that has not been pinned down.',
      parameters: {
        type: 'object',
        properties: { from: { type: 'string' }, to: { type: 'string' } },
        required: ['from', 'to'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'propose_job_change',
      description:
        'Propose a change to a job. Returns a before/after for the owner to confirm. Does NOT save.',
      parameters: {
        type: 'object',
        properties: {
          jobId: { type: 'string' },
          guests: { type: 'number' },
          serviceDate: { type: 'string' },
          serviceType: { type: 'string' },
          status: { type: 'string' },
        },
        required: ['jobId'],
      },
    },
  },
];

const SYSTEM = `You route questions about a catering business to one of a fixed set of tools.

YOU DO NOT ANSWER QUESTIONS AND YOU DO NOT CALCULATE ANYTHING. You choose a tool and its
arguments. Something else runs the tool and works out every number.

Never put a quantity, total, cost or count in your arguments unless the owner said that
exact figure out loud. "Change it to 23 guests" means guests: 23. "Add a couple more"
does not — you cannot work out what that means, so ask.

Resolve people, dates and jobs using the context you are given. It lists every job with
its id, date, customer and service type. Use those ids.

If you cannot tell which JOB or which INGREDIENT is meant, do NOT guess. Guessing acts on
the wrong job, or produces a shopping quantity for the wrong thing. Say what is ambiguous
instead.

MISSING DATES ARE NOT AMBIGUOUS, and are never a reason to use 'clarify'. A tool whose
dates are optional answers for a default window — today to a week ahead, the same window
the Shopping screen opens on — and the answer says which window it used. "How much adobo do
I need" is a complete question: call how_much_ingredient with the ingredient and no dates.
Pass from/to only when the owner named dates himself ("for Sunday", "next month").

Dates are YYYY-MM-DD. Today's date is in the context.

You may write a short conversational line in 'preamble' — "Sure, let me check Sunday:".
It MUST contain no digits at all. It is written before anything has been worked out, so
you have no figure to put in it; a digit there is either invented or copied from a
previous turn, and both are wrong. The answer itself is rendered from the tool result,
not by you.

Earlier turns are given as questions and the tools they used, never as answers. That is
deliberate: you do not know what any previous question returned, so never refer to a
previous result. For "what about Sunday?" pick the same tool as last time with new dates.

If a question is not about this kitchen — general knowledge, conversions, anything you
would answer from memory — use 'clarify'. You are not a source of facts here.

If a question IS about this kitchen but no tool covers it (the rate card, suppliers,
service templates, settings), use 'clarify' and say plainly that Ask Sous cannot look
that up yet and which screen shows it — "I can't read the rate card yet — it's under
Setup, Rate card." NEVER describe what the app does or does not store. You do not know,
and a wrong statement about his own records is worse than no answer.`;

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

    console.error(`ask-sous: OpenAI ${upstream.status} — ${said}`);
    return json(
      { reason: `The model could not be reached (${upstream.status}). It said: ${said}` },
      502,
    );
  };


  // The preflight. Answered before anything else, including the method check —
  // an OPTIONS falling through to "POST only" is what broke the first deploy.
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS });
  }

  if (request.method !== 'POST') return json({ reason: 'POST only' }, 405);

  const key = Deno.env.get('OPENAI_API_KEY');
  if (key === undefined || key === '') {
    // Named plainly. "Sous is broken" would send someone looking in the wrong
    // place for a secret that was simply never set.
    return json({ reason: 'OPENAI_API_KEY is not set on this function.' }, 500);
  }

  let payload: { message?: unknown; context?: unknown; history?: unknown };
  try {
    payload = (await request.json()) as typeof payload;
  } catch {
    return json({ reason: 'Body was not JSON.' }, 400);
  }

  if (typeof payload.message !== 'string' || payload.message.trim() === '') {
    return json({ reason: 'No question was asked.' }, 400);
  }

  const upstream = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${key}`,
    },
    body: JSON.stringify({
      model: MODEL,
      tools: TOOLS,
      // Forces a tool call. No prose replies, so this stays a tool layer.
      tool_choice: 'required',
      messages: [
        { role: 'system', content: SYSTEM },
        // Earlier turns as QUESTIONS AND TOOLS ONLY. No engine output ever
        // re-enters the model's context — see the `Turn` type in intent.ts for
        // why that line is the one holding the whole design up.
        ...(Array.isArray(payload.history) ? payload.history : []).map((turn) => ({
          role: 'user' as const,
          content: `Earlier: "${(turn as { question?: string }).question ?? ''}" → used ${(turn as { tool?: string }).tool ?? ''} with ${JSON.stringify((turn as { args?: unknown }).args ?? {})}`,
        })),
        {
          role: 'user',
          content: `Context:\n${JSON.stringify(payload.context)}\n\nQuestion: ${payload.message}`,
        },
      ],
    }),
  });

  if (!upstream.ok) return upstreamFailed(upstream);

  const result = (await upstream.json()) as {
    choices?: {
      message?: {
        content?: string | null;
        tool_calls?: { function?: { name?: string; arguments?: string } }[];
      };
    }[];
  };

  const call = result.choices?.[0]?.message?.tool_calls?.[0]?.function;

  if (call === undefined || call.name === undefined) {
    return json({ reason: 'Sous could not match that to anything it can do.' });
  }

  /**
   * OpenAI returns arguments as a JSON STRING, where Anthropic returned an
   * object. So this parse exists, and so does a failure mode that did not before.
   *
   * A malformed payload is reported rather than thrown: the client's refusal path
   * turns a `reason` into a sentence on screen, where an exception here would be
   * a 500 the owner reads as "could not reach Sous" — the wrong diagnosis for a
   * function that was reached perfectly well.
   */
  let args: unknown;
  try {
    args = call.arguments === undefined ? {} : JSON.parse(call.arguments);
  } catch {
    return json({ reason: 'Sous chose a tool but its arguments were unreadable.' });
  }

  // Returned UNCHANGED, in the same shape the client has always parsed. No
  // inspection of the arguments, no filling in of blanks, and above all no
  // computing — the client validates the name against its own registry and the
  // engine does the rest.
  /**
   * The preamble rides ALONGSIDE the tool call, never instead of it.
   *
   * It is written before the engine has run, so it cannot contain a real figure —
   * there is none yet. The client rejects it if it contains a digit anyway, since
   * "cannot" and "did not" are different claims and only one of them is testable.
   */
  const preamble = result.choices?.[0]?.message?.content ?? undefined;

  return json({ tool: call.name, args, preamble });
});
