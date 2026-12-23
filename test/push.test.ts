import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { bowl, seedDemoMatch } from '../src/matches.js';
import { pushKeys, sendWicketAlert } from '../src/push.js';
import { createApi, pool, resetDatabase } from './helpers.js';

const api = createApi();
const keys = { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) };
const chrome = (id: string) => `https://fcm.googleapis.com/fcm/send/${id}`;
const subscribe = (endpoint: string) => api.post('/api/push/subscribe').send({ endpoint, keys });
const saved = async () => (await pool.query('SELECT endpoint FROM push_subscriptions ORDER BY endpoint')).rows.map((r) => r.endpoint);

beforeAll(async () => {
  await resetDatabase();
  await seedDemoMatch(pool, 20);
});
afterAll(() => pool.end());

it('gives every server and every restart the same public key', async () => {
  const first = (await api.get('/api/push/key')).body.publicKey;
  expect(first).toMatch(/^[\w-]{87}$/);
  expect((await pushKeys(pool)).publicKey).toBe(first);
});
it('saves a browser subscription once, and removes it', async () => {
  for (const url of [chrome('1'), chrome('1'), 'https://web.push.apple.com/abc', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://db5p.notify.windows.com/w/?token=1']) {
    expect((await subscribe(url)).status).toBe(201);
  }
  expect(await saved()).toHaveLength(4);
  expect((await api.delete('/api/push/subscribe').send({ endpoint: chrome('1') })).status).toBe(204);
  expect(await saved()).toHaveLength(3);
});
it.each(['http://fcm.googleapis.com/x', 'https://fcm.googleapis.com.evil.example/x', 'https://169.254.169.254/latest', 'https://localhost/x', 'https://fcm.googleapis.com:8443/x', 'nonsense'])(
  'never makes the server call %s', async (endpoint) => expect((await subscribe(endpoint)).status).toBe(400));
it('tells every subscriber about a wicket and forgets the ones that are gone', async () => {
  await pool.query('TRUNCATE push_subscriptions');
  await subscribe(chrome('gone'));
  await subscribe(chrome('here'));
  const ball = (await bowl(pool, 'demo', 3, 'wicket'))!;
  const send = vi.fn(async (to: { endpoint: string }) => {
    if (to.endpoint.endsWith('gone')) throw Object.assign(new Error('gone'), { statusCode: 410 });
  });
  await sendWicketAlert(pool, ball, send as never);
  expect(send).toHaveBeenCalledTimes(2);
  const [, payload, options] = send.mock.calls[0] as unknown as [unknown, string, { TTL: number; topic: string }];
  expect(JSON.parse(payload).body).toContain(`${ball.wicket!.batter} is out`);
  expect(options).toMatchObject({ TTL: 60, topic: 'wicket' });
  expect(await saved()).toEqual([chrome('here')]);
});
