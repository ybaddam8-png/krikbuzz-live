import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';

const MODEL = process.env.GEMINI_MODEL ?? 'gemini-3.5-flash-lite';
const URL_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

// The free tier is reported to allow about 500 calls a day and 10 a minute. Each job has its own
// share, so a busy chat can never use up the calls that commentary needs.
const DAILY_SHARE = { commentary: 250, moderation: 120, ask: 120 };
const PER_MINUTE = 9;

export type Job = keyof typeof DAILY_SHARE;

/** Gemini refused to read the prompt. For chat moderation, that is an answer in itself. */
export class BlockedError extends Error {}

export interface Llm {
  /** Ask for JSON in the given shape. Throws if the model is slow, busy, over budget or wrong. */
  json<T>(job: Job, prompt: string, shape: z.ZodType<T>, timeoutMs: number): Promise<T>;
}

export function createGemini(apiKey: string, fetchFn: typeof fetch = fetch): Llm {
  let day = '';
  let used = { commentary: 0, moderation: 0, ask: 0 };
  let recent: number[] = [];

  function spend(job: Job) {
    // Google resets the daily count at midnight in California.
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });
    if (today !== day) {
      day = today;
      used = { commentary: 0, moderation: 0, ask: 0 };
    }
    recent = recent.filter((t) => t > Date.now() - 60_000);
    if (used[job] >= DAILY_SHARE[job]) throw new Error(`the daily share for ${job} is used up`);
    if (recent.length >= PER_MINUTE) throw new Error('too many AI calls this minute');
    used[job]++;
    recent.push(Date.now());
  }

  return {
    async json(job, prompt, shape, timeoutMs) {
      spend(job);
      const { $schema: _unused, ...schema } = z.toJSONSchema(shape);
      const signal = AbortSignal.timeout(timeoutMs); // covers the retry as well
      const call = () => fetchFn(`${URL_BASE}/${MODEL}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { responseFormat: { text: { mimeType: 'APPLICATION_JSON', schema } } },
        }),
        signal,
      });
      let res = await call();
      if (res.status === 503) { // overloaded, which often passes in a moment
        await delay(500);
        res = await call();
      }
      if (!res.ok) throw new Error(`Gemini answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
      const body = (await res.json()) as {
        promptFeedback?: { blockReason?: string };
        candidates?: { finishReason?: string; content?: { parts?: { text?: string }[] } }[];
      };
      const candidate = body.candidates?.[0];
      if (body.promptFeedback?.blockReason || candidate?.finishReason === 'SAFETY') throw new BlockedError('blocked by Gemini');
      const text = candidate?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
      return shape.parse(JSON.parse(text)); // never trust the shape, even though we asked for it
    },
  };
}
