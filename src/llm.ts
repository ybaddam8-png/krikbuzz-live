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

// Other companies' free services, asked in turn only when both Gemini models have failed or are out of
// calls. Their free plans are small, so most calls go to chat checks. Commentary has templates to fall
// back on and gets none.
const BACKUPS = {
  groq: {
    url: 'https://api.groq.com/openai/v1/chat/completions',
    model: 'openai/gpt-oss-120b',
    share: { commentary: 0, moderation: 80, ask: 20 }, // of 100 a day, console.groq.com/docs/rate-limits
    extra: { reasoning_effort: 'low', include_reasoning: false },
  },
  openrouter: {
    url: 'https://openrouter.ai/api/v1/chat/completions',
    model: 'openrouter/free', // whichever free model is up, as they come and go
    share: { commentary: 0, moderation: 40, ask: 10 }, // of 50 a day, openrouter.ai/docs/api_reference/limits
    extra: { provider: { data_collection: 'deny' } }, // fans' words must not train anyone's model
  },
} satisfies Record<string, { url: string; model: string; share: Record<Job, number>; extra: object }>;

type Backup = keyof typeof BACKUPS;
const BACKUP_TIMEOUT_MS = 4000; // their own limit, as a Gemini that never answers has used up the first

// A fan is waiting on these two, so after this long the backup is asked as well and the first answer wins.
// Commentary is written ahead of time and is slow by nature, so it moves on only after a failure.
const ASK_BACKUP_AFTER_MS: Partial<Record<Job, number>> = { moderation: 1500, ask: 1500 };

/** Gemini refused to read the prompt. For chat moderation, that is an answer in itself. */
export class BlockedError extends Error {}

export interface Llm {
  /** Ask for JSON in the given shape. Throws if the model is slow, busy, over budget or wrong. */
  json<T>(job: Job, prompt: string, shape: z.ZodType<T>, timeoutMs: number): Promise<T>;
}

/** Gemini, with the other services behind it for whichever keys are given. */
export function createGemini(apiKey: string, fetchFn: typeof fetch = fetch, keys: Partial<Record<Backup, string>> = {}): Llm {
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

      async function callBackup(name: Backup): Promise<T> {
        const { url, model, share, extra } = BACKUPS[name];
        spend(name, job, share);
        const res = await fetchFn(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${keys[name]}` },
          body: JSON.stringify({
            model,
            messages: [
              { role: 'system', content: `Reply with JSON only, matching this JSON schema: ${JSON.stringify(schema)}` },
              { role: 'user', content: prompt },
            ],
            response_format: { type: 'json_object' },
            ...extra,
          }),
          signal: AbortSignal.timeout(BACKUP_TIMEOUT_MS),
        });
        if (!res.ok) throw new Error(`${name} answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
        const body = (await res.json()) as { choices?: { message?: { content?: string } }[] };
        const content = body.choices?.[0]?.message?.content ?? '';
        // Some free models wrap the JSON in a code fence, so take it from the first brace to the last.
        return shape.parse(JSON.parse(content.slice(content.indexOf('{'), content.lastIndexOf('}') + 1)));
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
            else if (!waiting) void lastResort();
          });
        };
        // Both Gemini models have failed. If the others fail too, the caller hears what Gemini said.
        const lastResort = async () => {
          for (const name of Object.keys(BACKUPS) as Backup[]) {
            if (!keys[name] || !BACKUPS[name].share[job]) continue;
            try {
              return resolve(await callBackup(name));
            } catch (err) {
              console.error((err as Error).message);
            }
          }
          reject(errors[0]);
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
