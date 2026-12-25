import { z } from 'zod';

const MODEL = process.env.GEMINI_MODEL ?? 'gemini-3.5-flash-lite';
const BACKUP_MODEL = 'gemini-3.1-flash-lite'; // also free, with limits of its own
const URL_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

// The free tier is reported to allow about 500 calls a day and 10 a minute, for each model. Each job
// has its own share, so a busy chat can never use up the calls that commentary needs.
// Commentary has a template to fall back on and moderation has not, so moderation gets the most.
const DAILY_SHARE = { commentary: 150, moderation: 250, ask: 90 };
// A job is refused once this many calls, of any kind, have gone to a model in the last minute.
// So questions and commentary can never take the last three, which are kept for checking the chat.
const PER_MINUTE = { moderation: 9, ask: 6, commentary: 5 };

export type Job = keyof typeof DAILY_SHARE;

// Groq is another company's free service, asked only when both Gemini models have failed or are out of
// calls. Its free plan allows 10 calls a minute and 100 a day (console.groq.com/docs/rate-limits), so
// most go to chat checks. Commentary has templates to fall back on and gets none.
const GROQ_MODEL = 'openai/gpt-oss-120b';
const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
const GROQ_SHARE: Record<Job, number> = { commentary: 0, moderation: 80, ask: 20 };
const GROQ_TIMEOUT_MS = 4000; // its own limit, as a Gemini that never answers has used up the first

// A fan is waiting on these two, so after this long the backup is asked as well and the first answer wins.
// Commentary is written ahead of time and is slow by nature, so it moves on only after a failure.
const ASK_BACKUP_AFTER_MS: Partial<Record<Job, number>> = { moderation: 1500, ask: 1500 };
// Seen live: both Gemini models hung, so a fan waited 7 seconds before Groq was asked. Now it is asked after this long.
const ASK_GROQ_AFTER_MS: Partial<Record<Job, number>> = { moderation: 3500, ask: 3500 };

// How hard Gemini thinks before it answers. These models hardly think unless told to, and in a trial of 200 balls
// that gave stubs and repeats. Commentary is written minutes ahead, so it has the time. The other jobs must be quick.
const THINKING: Partial<Record<Job, 'HIGH'>> = { commentary: 'HIGH' };

/** Gemini refused to read the prompt. For chat moderation, that is an answer in itself. */
export class BlockedError extends Error {}

export interface Llm {
  /** Ask for JSON in the given shape. Throws if the model is slow, busy, over budget or wrong. */
  json<T>(job: Job, prompt: string, shape: z.ZodType<T>, timeoutMs: number): Promise<T>;
}

/** Gemini, with Groq behind it when a Groq key is given. */
export function createGemini(apiKey: string, fetchFn: typeof fetch = fetch, groqKey?: string): Llm {
  const budgets = new Map<string, { day: string; used: Record<Job, number>; recent: number[] }>();

  function spend(model: string, job: Job, share: Record<Job, number> = DAILY_SHARE) {
    // Google resets the daily count at midnight in California.
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });
    let budget = budgets.get(model);
    if (budget?.day !== today) {
      budget = { day: today, used: { commentary: 0, moderation: 0, ask: 0 }, recent: [] };
      budgets.set(model, budget);
    }
    budget.recent = budget.recent.filter((t) => t > Date.now() - 60_000);
    if (budget.used[job] >= share[job]) throw new Error(`the daily share for ${job} is used up`);
    if (budget.recent.length >= PER_MINUTE[job]) throw new Error('too many AI calls this minute');
    budget.used[job]++;
    budget.recent.push(Date.now());
  }

  return {
    json<T>(job: Job, prompt: string, shape: z.ZodType<T>, timeoutMs: number) {
      const { $schema: _unused, ...schema } = z.toJSONSchema(shape);
      const signal = AbortSignal.timeout(timeoutMs); // covers the backup as well

      async function call(model: string): Promise<T> {
        spend(model, job);
        const res = await fetchFn(`${URL_BASE}/${model}:generateContent`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: {
              responseFormat: { text: { mimeType: 'APPLICATION_JSON', schema } },
              ...(THINKING[job] && { thinkingConfig: { thinkingLevel: THINKING[job] } }),
            },
          }),
          signal,
        });
        if (!res.ok) throw new Error(`Gemini answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
        const body = (await res.json()) as {
          promptFeedback?: { blockReason?: string };
          candidates?: { finishReason?: string; content?: { parts?: { text?: string }[] } }[];
        };
        const candidate = body.candidates?.[0];
        if (body.promptFeedback?.blockReason || candidate?.finishReason === 'SAFETY') throw new BlockedError('blocked by Gemini');
        const text = candidate?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
        return shape.parse(JSON.parse(text)); // never trust the shape, even though we asked for it
      }

      async function callGroq(): Promise<T> {
        spend(GROQ_MODEL, job, GROQ_SHARE);
        const res = await fetchFn(GROQ_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${groqKey}` },
          body: JSON.stringify({
            model: GROQ_MODEL,
            messages: [
              { role: 'system', content: `Reply with JSON only, matching this JSON schema: ${JSON.stringify(schema)}` },
              { role: 'user', content: prompt },
            ],
            response_format: { type: 'json_object' },
            reasoning_effort: 'low',
            include_reasoning: false,
          }),
          signal: AbortSignal.timeout(GROQ_TIMEOUT_MS),
        });
        if (!res.ok) throw new Error(`Groq answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
        const body = (await res.json()) as { choices?: { message?: { content?: string } }[] };
        return shape.parse(JSON.parse(body.choices?.[0]?.message?.content ?? ''));
      }

      // Ask the first model. Ask the backup when the first one fails, or is slow and a fan is waiting.
      return new Promise<T>((resolve, reject) => {
        const errors: unknown[] = [];
        let waiting = 0;
        let backedUp = false;
        let slow: ReturnType<typeof setTimeout> | undefined;
        let slower: ReturnType<typeof setTimeout> | undefined;
        let groqAsked = false;
        const run = (model: string) => {
          waiting++;
          call(model).then((answer) => {
            clearTimeout(slow);
            clearTimeout(slower);
            resolve(answer);
          }, (err: unknown) => {
            waiting--;
            errors.push(err);
            // A refusal to read the prompt is an answer, so the backup is not asked to overrule it.
            if (err instanceof BlockedError) {
              clearTimeout(slow);
              clearTimeout(slower);
              reject(err);
            } else if (!backedUp) backUp();
            else if (!waiting) lastResort();
          });
        };
        // Both Gemini models have failed, or are slow. If Groq fails too, the caller hears what Gemini said.
        const lastResort = () => {
          clearTimeout(slower);
          if (groqAsked || !groqKey || !GROQ_SHARE[job]) {
            if (!waiting) reject(errors[0]);
            return;
          }
          groqAsked = true;
          waiting++;
          callGroq().then(resolve, (err: unknown) => {
            console.error((err as Error).message);
            waiting--;
            if (!waiting) reject(errors[0]); // else Gemini may still answer
          });
        };
        const backUp = () => {
          clearTimeout(slow);
          backedUp = true;
          run(BACKUP_MODEL);
        };
        const after = ASK_BACKUP_AFTER_MS[job];
        if (after) slow = setTimeout(backUp, after);
        const groqAfter = ASK_GROQ_AFTER_MS[job];
        if (groqAfter && groqKey) slower = setTimeout(lastResort, groqAfter);
        run(MODEL);
      });
    },
  };
}
