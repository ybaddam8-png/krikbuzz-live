import { expect, it, vi } from 'vitest';
import { z } from 'zod';
import { BlockedError, createGemini } from '../src/llm.js';

const shape = z.object({ ok: z.boolean() });
const reply = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status }));
const text = (value: string) => ({ candidates: [{ content: { parts: [{ text: value }] } }] });

it('sends the key in a header and returns checked JSON', async () => {
  const fetchFn = reply(text('{"ok":true}'));
  expect(await createGemini('my-key', fetchFn).json('ask', 'hello', shape, 1000)).toEqual({ ok: true });
  const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).not.toContain('my-key');
  expect(init.headers).toMatchObject({ 'x-goog-api-key': 'my-key' });
});
it('throws on an error, a wrong shape and a blocked prompt', async () => {
  const call = (f: typeof fetch) => createGemini('k', f).json('ask', 'x', shape, 1000);
  await expect(call(reply({ error: 'quota' }, 429))).rejects.toThrow('429');
  await expect(call(reply(text('{"ok":"yes"}')))).rejects.toThrow();
  await expect(call(reply({ promptFeedback: { blockReason: 'SAFETY' } }))).rejects.toThrow(BlockedError);
});
it('tries the backup model when the first one is overloaded or out of quota', async () => {
  const replies = (...statuses: number[]) => vi.fn(async () => {
    const status = statuses.shift()!;
    return new Response(JSON.stringify(status === 200 ? text('{"ok":true}') : {}), { status });
  });
  const recovers = replies(503, 200);
  expect(await createGemini('k', recovers).json('ask', 'x', shape, 2000)).toEqual({ ok: true });
  const [first, second] = (recovers.mock.calls as unknown as [string][]).map(([url]) => url);
  expect(first).toContain('gemini-3.5-flash-lite');
  expect(second).toContain('gemini-3.1-flash-lite');
  const stillDown = replies(503, 503, 200);
  await expect(createGemini('k', stillDown).json('ask', 'x', shape, 2000)).rejects.toThrow('503');
  expect(stillDown).toHaveBeenCalledTimes(2);
  const overQuota = replies(429, 200);
  expect(await createGemini('k', overQuota).json('ask', 'x', shape, 2000)).toEqual({ ok: true });
});
it('stops before the free limits of each model', async () => {
  const fetchFn = reply(text('{"ok":true}'));
  const gemini = createGemini('k', fetchFn);
  const results = await Promise.allSettled(Array.from({ length: 20 }, () => gemini.json('moderation', 'x', shape, 1000)));
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(18);
  const urls = (fetchFn.mock.calls as unknown as [string][]).map(([url]) => url);
  expect(urls.filter((u) => u.includes('gemini-3.5'))).toHaveLength(9);
  expect(urls.filter((u) => u.includes('gemini-3.1'))).toHaveLength(9);
});

// Seen on a private copy: 18 questions in a minute made the next chat check fail.
it('keeps calls each minute for the chat, however many questions are asked', async () => {
  const gemini = createGemini('k', reply(text('{"ok":true}')));
  const ran = async (job: 'ask' | 'moderation', times: number) => (await Promise.allSettled(
    Array.from({ length: times }, () => gemini.json(job, 'x', shape, 1000)))).filter((r) => r.status === 'fulfilled').length;
  expect(await ran('ask', 30)).toBe(12);
  expect(await ran('moderation', 30)).toBe(6);
});

/** The first model never answers; the backup answers at once. */
const slowFirst = () => vi.fn((url: string, init: RequestInit) => new Promise<Response>((resolve, reject) => {
  if (init.signal!.aborted) return reject(new Error('timed out')); // as the real fetch does
  init.signal!.addEventListener('abort', () => reject(new Error('timed out')));
  if (url.includes('gemini-3.1')) resolve(new Response(JSON.stringify(text('{"ok":true}'))));
}));

it.each(['moderation', 'ask'] as const)('asks the backup too when %s is slow', async (job) => {
  const fetchFn = slowFirst();
  const started = Date.now();
  expect(await createGemini('k', fetchFn as unknown as typeof fetch).json(job, 'x', shape, 6000)).toEqual({ ok: true });
  expect(Date.now() - started).toBeLessThan(3000);
});

it('does not double up on commentary, which is slow by nature', async () => {
  const fetchFn = slowFirst();
  await expect(createGemini('k', fetchFn as unknown as typeof fetch).json('commentary', 'x', shape, 2000)).rejects.toThrow('timed out');
});
