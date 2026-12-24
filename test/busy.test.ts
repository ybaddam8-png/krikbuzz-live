import { expect, it } from 'vitest';
import { levelFor } from '../src/busy.js';
import { createCache } from '../src/cache.js';

it('switches off one thing more for each step of lag', () => {
  expect([0, 199, 200, 399, 400, 800, 5000, NaN].map(levelFor)).toEqual([0, 0, 1, 1, 2, 3, 3, 0]);
});

it('loads once for everyone who asks at the same moment, and again when the copy is old', async () => {
  let loads = 0;
  const get = createCache(20, async (key: string) => `${key} ${++loads}`);
  expect(await Promise.all([get('a'), get('a'), get('a')])).toEqual(['a 1', 'a 1', 'a 1']);
  expect(await get('a')).toBe('a 1');
  await new Promise((r) => setTimeout(r, 30));
  expect(await get('a')).toBe('a 2');
  get.forget('a'); // what it was made from has changed
  expect(await get('a')).toBe('a 3');
});

it('keeps neither a failure nor an empty answer', async () => {
  let loads = 0;
  const get = createCache(60_000, async (key: string) => {
    if (++loads === 1) throw new Error('database away');
    return key === 'none' ? null : loads;
  });
  await expect(get('a')).rejects.toThrow('away');
  expect(await get('a')).toBe(2);
  expect([await get('none'), await get('none'), loads]).toEqual([null, null, 4]);
});
