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

// A fan is waiting on these two, so after this long the backup is asked as well and the first answer wins.
// Commentary is written ahead of time and is slow by nature, so it moves on only after a failure.
const ASK_BACKUP_AFTER_MS: Partial<Record<Job, number>> = { moderation: 1500, ask: 1500 };

/** Gemini refused to read the prompt. For chat moderation, that is an answer in itself. */
export class BlockedError extends Error {}

export interface Llm {
  /** Ask for JSON in the given shape. Throws if the model is slow, busy, over budget or wrong. */
  json<T>(job: Job, prompt: string, shape: z.ZodType<T>, timeoutMs: number): Promise<T>;
}

export function createGemini(apiKey: string, fetchFn: typeof fetch = fetch): Llm {
  const budgets = new Map<string, { day: string; used: Record<Job, number>; recent: number[] }>();

  function spend(model: string, job: Job) {
    // Google resets the daily count at midnight in California.
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });
    let budget = budgets.get(model);
    if (budget?.day !== today) {
      budget = { day: today, used: { commentary: 0, moderation: 0, ask: 0 }, recent: [] };
      budgets.set(model, budget);
    }
    budget.recent = budget.recent.filter((t) => t > Date.now() - 60_000);
    if (budget.used[job] >= DAILY_SHARE[job]) throw new Error(`the daily share for ${job} is used up`);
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
            generationConfig: { responseFormat: { text: { mimeType: 'APPLICATION_JSON', schema } } },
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

      // Ask the first model. Ask the backup when the first one fails, or is slow and a fan is waiting.
      return new Promise<T>((resolve, reject) => {
        const errors: unknown[] = [];
        let waiting = 0;
        let backedUp = false;
        let slow: ReturnType<typeof setTimeout> | undefined;
        const run = (model: string) => {
          waiting++;
          call(model).then((answer) => {
            clearTimeout(slow);
            resolve(answer);
          }, (err: unknown) => {
            waiting--;
            errors.push(err);
            // A refusal to read the prompt is an answer, so the backup is not asked to overrule it.
            if (err instanceof BlockedError) {
              clearTimeout(slow);
              reject(err);
            } else if (!backedUp) backUp();
            else if (!waiting) reject(errors[0]);
          });
        };
        const backUp = () => {
          clearTimeout(slow);
          backedUp = true;
          run(BACKUP_MODEL);
        };
        const after = ASK_BACKUP_AFTER_MS[job];
        if (after) slow = setTimeout(backUp, after);
        run(MODEL);
      });
    },
  };
}
