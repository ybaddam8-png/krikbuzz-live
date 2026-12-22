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
it('tries the backup model when Gemini is overloaded, but not when the quota is used up', async () => {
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
  await expect(createGemini('k', overQuota).json('ask', 'x', shape, 2000)).rejects.toThrow('429');
  expect(overQuota).toHaveBeenCalledTimes(1);
});
it('stops before the free limits', async () => {
  const fetchFn = reply(text('{"ok":true}'));
  const gemini = createGemini('k', fetchFn);
  const results = await Promise.allSettled(Array.from({ length: 12 }, () => gemini.json('ask', 'x', shape, 1000)));
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(9);
  expect(fetchFn).toHaveBeenCalledTimes(9);
});
