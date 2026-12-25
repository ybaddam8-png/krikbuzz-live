import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createApp } from '../src/app.js';
import { seedUser } from '../src/auth.js';
import { createHub, type Hub } from '../src/hub.js';
import { bowl, seedDemoMatch } from '../src/matches.js';
import { createApi, databaseUrl, pool, resetDatabase, secret } from './helpers.js';

// The "Required contract" of the brief, one test for each line of it, in the same order.

const api = createApi();
const server = createServer();
let hub: Hub;
const tokens: Record<string, string> = {};
const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });

beforeAll(async () => {
  await resetDatabase();
  await seedDemoMatch(pool, 20);
  await seedUser(pool, 'admin@krikbuzz.test', 'admin-password', 'Admin', 'admin');
  for (let i = 0; i < 5; i++) await bowl(pool, 'demo', 3);
  hub = await createHub(pool, server, databaseUrl);
  await new Promise<void>((resolve) => server.listen(0, resolve));
});
afterAll(async () => { hub.close(); server.close(); await pool.end(); });

it('GET /api/health', async () => {
  expect((await api.get('/api/health')).body).toEqual({ status: 'ok' });
});

it('POST /api/auth/signup and /api/auth/login give a token and the user', async () => {
  const user = { email: 'asha@example.com', name: 'Asha', role: 'fan' };
  const signup = await api.post('/api/auth/signup').send({ email: user.email, password: 'secret1', name: user.name });
  expect(signup.body).toEqual({ token: expect.any(String), user: { id: expect.any(String), ...user } });
  const login = await api.post('/api/auth/login').send({ email: user.email, password: 'secret1' });
  expect(login.body).toEqual({ token: expect.any(String), user: signup.body.user });
  tokens.fan = login.body.token;
  tokens.admin = (await api.post('/api/auth/login').send({ email: 'admin@krikbuzz.test', password: 'admin-password' })).body.token;
});

it('GET /api/matches holds the demo match', async () => {
  expect((await api.get('/api/matches')).body.matches).toContainEqual(expect.objectContaining({ id: 'demo', status: 'live', lastSeq: 5 }));
});

it('GET /api/matches/:id/balls?since= gives every ball after seq', async () => {
  const { balls } = (await api.get('/api/matches/demo/balls?since=2')).body;
  expect(balls.map((b: { seq: number }) => b.seq)).toEqual([3, 4, 5]);
});

it('the WebSocket sends missed balls first, then live ones, each with type "ball" and the next seq', async () => {
  const socket = new WebSocket(`ws://localhost:${(server.address() as AddressInfo).port}/ws?matchId=demo&since=3`);
  const got: { type: string; seq: number }[] = [];
  socket.on('message', (data) => got.push(JSON.parse(String(data))));
  await expect.poll(() => got.length).toBe(2);
  await bowl(pool, 'demo', 3);
  await expect.poll(() => got.map((b) => [b.type, b.seq])).toEqual([['ball', 4], ['ball', 5], ['ball', 6]]);
  socket.terminate();
});

it('POST /api/matches/:id/predictions takes innings, over and one of three buckets, once for each over', async () => {
  const guess = (body: object) => api.post('/api/matches/demo/predictions').set(as('fan')).send(body);
  for (const [i, bucket] of ['0-5', '6-10', '11+'].entries()) expect((await guess({ innings: 1, over: 5 + i, bucket })).status, bucket).toBe(201);
  expect((await guess({ innings: 1, over: 5, bucket: '6-10' })).status).toBe(409);
  expect((await guess({ innings: 1, over: 0, bucket: '0-5' })).status, 'an over that has started').toBe(409);
  expect((await guess({ innings: 1, over: 9, bucket: '7' })).status).toBe(400);
});

it('GET /api/matches/:id/leaderboard', async () => {
  const { leaderboard } = (await api.get('/api/matches/demo/leaderboard')).body;
  expect(leaderboard).toEqual([expect.objectContaining({ name: 'Asha', points: 0, predictions: 3 })]);
});

it('POST /api/matches/:id/chat posts a message, and refuses abuse with 422', async () => {
  const say = (text: string) => api.post('/api/matches/demo/chat').set(as('fan')).send({ text });
  expect((await say('What a shot!')).status).toBe(201);
  expect((await say('fuck you')).status).toBe(422);
});

it('POST /api/matches/:id/ask answers from the stored balls, and refuses what they do not hold', async () => {
  const ask = async (question: string) => (await api.post('/api/matches/demo/ask').send({ question })).body.answer;
  const { match } = (await api.get('/api/matches/demo')).body;
  expect(await ask('What is the score?')).toContain(`${match.score.runs}/${match.score.wickets}`);
  expect(await ask('What is the weather like?')).not.toMatch(/\d/);
});

it('POST /api/matches/:id/simulate is admin only', async () => {
  const simulate = () => api.post('/api/matches/demo/simulate');
  expect((await simulate()).status).toBe(401);
  expect((await simulate().set(as('fan'))).status).toBe(403);
  expect((await simulate().set(as('admin'))).body.ball).toMatchObject({ type: 'ball', seq: 7 });
});

describe('docs/openapi.yaml', () => {
  it('names every route of the server, and no other', () => {
    const app = createApp({ pool, jwtSecret: secret, bowlBall: async () => null, moderate: async () => null, ask: async () => null });
    const served = app.router.stack.flatMap(({ route }) => route
      ? route.stack.map(({ method }) => `${method} ${route.path.replace(/:(\w+)/g, '{$1}')}`) : []);
    const written: string[] = [];
    let path = '';
    for (const line of readFileSync('docs/openapi.yaml', 'utf8').split('\ncomponents:')[0]!.split('\n')) {
      path = /^ {2}(\/\S+):$/.exec(line)?.[1] ?? path;
      const method = /^ {4}(get|post|delete):$/.exec(line)?.[1];
      if (method) written.push(`${method} ${path}`);
    }
    expect(written.toSorted()).toEqual([...new Set(served)].toSorted());
  });
});
