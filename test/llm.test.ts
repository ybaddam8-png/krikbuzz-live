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
// In a trial of 200 balls this turned 7-word stubs into whole sentences. It took 79 seconds, too slow for a waiting fan.
it('asks Gemini to think hard about commentary, and about nothing a fan waits for', async () => {
  const fetchFn = reply(text('{"ok":true}'));
  for (const job of ['commentary', 'moderation', 'ask'] as const) await createGemini('k', fetchFn).json(job, 'x', shape, 1000);
  const levels = (fetchFn.mock.calls as unknown as [string, RequestInit][]).map(([, init]) => JSON.parse(String(init.body)).generationConfig.thinkingConfig?.thinkingLevel);
  expect(levels).toEqual(['HIGH', undefined, undefined]);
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

// A second free service, for when both Gemini models have failed or are out of calls.
const groqText = (value: string) => ({ choices: [{ message: { content: value } }] });
/** Gemini answers with this status; Groq answers ok. */
const geminiDown = (status = 503) => vi.fn(async (url: string, _init: RequestInit) => new Response(
  JSON.stringify(url.includes('groq') ? groqText('{"ok":true}') : {}), { status: url.includes('groq') ? 200 : status }));
const urls = (fetchFn: { mock: { calls: unknown[][] } }) => fetchFn.mock.calls.map(([url]) => String(url));
const withGroq = (fetchFn: unknown) => createGemini('k', fetchFn as typeof fetch, 'groq-key');

it.each(['moderation', 'ask'] as const)('asks Groq for %s once both Gemini models have failed', async (job) => {
  const fetchFn = geminiDown();
  expect(await withGroq(fetchFn).json(job, 'hello', shape, 2000)).toEqual({ ok: true });
  expect(urls(fetchFn)).toHaveLength(3);
  const [url, init] = fetchFn.mock.calls[2]!;
  expect(url).toBe('https://api.groq.com/openai/v1/chat/completions');
  expect(init.headers).toMatchObject({ Authorization: 'Bearer groq-key' });
  const sent = JSON.parse(init.body as string);
  expect(sent).toMatchObject({ model: 'openai/gpt-oss-120b', response_format: { type: 'json_object' } });
  expect(sent.messages.at(-1).content).toBe('hello');
  expect(sent.messages[0].content).toContain('"ok"'); // the shape wanted
});
it('never asks Groq to overrule a refusal, or to write commentary', async () => {
  const blocked = reply({ promptFeedback: { blockReason: 'SAFETY' } });
  await expect(withGroq(blocked).json('moderation', 'x', shape, 1000)).rejects.toThrow(BlockedError);
  expect(urls(blocked).some((u) => u.includes('groq'))).toBe(false);
  const down = geminiDown();
  await expect(withGroq(down).json('commentary', 'x', shape, 1000)).rejects.toThrow('503');
  expect(urls(down).some((u) => u.includes('groq'))).toBe(false);
});
it('gives up with what Gemini said when Groq fails too, and checks its answer', async () => {
  const fetchFn = vi.fn(async (url: string) => (url.includes('groq')
    ? new Response(JSON.stringify(groqText('{"ok":"yes"}'))) : new Response('{}', { status: 503 })));
  await expect(withGroq(fetchFn).json('moderation', 'x', shape, 1000)).rejects.toThrow('503');
  expect(fetchFn).toHaveBeenCalledTimes(3);
});
it('uses Groq when Gemini is out of calls, within its own smaller limits', async () => {
  const fetchFn = vi.fn(async (url: string) => new Response(JSON.stringify(url.includes('groq') ? groqText('{"ok":true}') : text('{"ok":true}'))));
  const llm = withGroq(fetchFn);
  const results = await Promise.allSettled(Array.from({ length: 40 }, () => llm.json('moderation', 'x', shape, 1000)));
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(27); // 9 a minute from each of the three
  expect(urls(fetchFn).filter((u) => u.includes('groq'))).toHaveLength(9);
});
it.each(['moderation', 'ask'] as const)('asks Groq for %s after a few seconds of silence, and keeps listening to Gemini', async (job) => {
  const from = (groqStatus: number) => vi.fn((url: string, init: RequestInit) => new Promise<Response>((resolve, reject) => {
    init.signal!.addEventListener('abort', () => reject(new Error('timed out')));
    if (url.includes('groq')) resolve(new Response(JSON.stringify(groqText('{"ok":true}')), { status: groqStatus }));
    else if (groqStatus !== 200 && url.includes('gemini-3.1')) setTimeout(() => resolve(new Response(JSON.stringify(text('{"ok":true}')))), 3000);
  }));
  const started = Date.now();
  const [quick, late] = [from(200), from(503)];
  await Promise.all([withGroq(quick).json(job, 'x', shape, 7000), withGroq(late).json(job, 'x', shape, 7000)]
    .map((answer) => expect(answer).resolves.toEqual({ ok: true }))); // the second comes from Gemini, after Groq has failed
  expect(Date.now() - started).toBeLessThan(6000);
  expect(urls(quick).filter((u) => u.includes('groq'))).toHaveLength(1);
}, 10_000);
it('still has time for Groq when Gemini never answers', async () => {
  const fetchFn = vi.fn((url: string, init: RequestInit) => new Promise<Response>((resolve, reject) => {
    if (init.signal!.aborted) return reject(new Error('timed out'));
    init.signal!.addEventListener('abort', () => reject(new Error('timed out')));
    if (url.includes('groq')) resolve(new Response(JSON.stringify(groqText('{"ok":true}'))));
  }));
  expect(await withGroq(fetchFn).json('moderation', 'x', shape, 1700)).toEqual({ ok: true });
});
