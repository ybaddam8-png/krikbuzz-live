import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { inTransaction, notify } from '../src/db.js';
import { createHub, type Hub } from '../src/hub.js';
import { ballsSince, bowl, getMatch, seedDemoMatch, type LiveBall } from '../src/matches.js';
import { predict } from '../src/predictions.js';
import { databaseUrl, pool, resetDatabase } from './helpers.js';

let server: Server;
let hub: Hub;
const sockets: WebSocket[] = [];

const save = async () => (await bowl(pool, 'demo', 1000))!;
/** Bowl to the end of the over. An innings can end in the middle of one, and then guesses are scored at once. */
async function bowlOver() {
  let ball;
  do ball = await save(); while (!ball.overComplete && !ball.inningsComplete);
}

async function fan(query: string, on = server) {
  const { port } = on.address() as AddressInfo;
  const socket = new WebSocket(`ws://localhost:${port}/ws?${query}`);
  sockets.push(socket);
  const balls: LiveBall[] = [];
  socket.on('message', (data) => balls.push(JSON.parse(String(data))));
  await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
  return { socket, balls, seqs: () => balls.flatMap((b) => b.seq ?? []) }; // an innings summary has no seq
}
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

beforeAll(async () => {
  await resetDatabase();
  await seedDemoMatch(pool, 20);
  for (let i = 0; i < 5; i++) await save();
  server = createServer();
  hub = await createHub(pool, server, databaseUrl);
  await new Promise<void>((resolve) => server.listen(0, resolve));
});
afterEach(() => { for (const s of sockets.splice(0)) s.terminate(); });
afterAll(async () => {
  hub.close();
  server.close();
  await pool.end();
});

it('sends one ball to 50 fans', async () => {
  const fans = await Promise.all(range(1, 50).map(() => fan('matchId=demo')));
  const ball = await save();
  await expect.poll(() => fans.every((f) => f.balls.length === 1)).toBe(true);
  expect(fans[49]!.balls[0]).toEqual(ball);
});

it('replays missed balls in order, then goes live', async () => {
  const f = await fan('matchId=demo&since=2');
  const last = await save();
  await expect.poll(f.seqs).toEqual(range(3, last.seq));
});

it('hands recent balls to plain web requests from memory', async () => {
  const last = await save();
  await expect.poll(() => hub.recent('demo', last.seq - 1)).toEqual([last]);
  expect(hub.recent('demo', 0)).toEqual(await ballsSince(pool, 'demo', 0));
  expect(hub.recent('demo', last.seq + 5)).toEqual([]);
  expect(hub.recent('nope', 0)).toBeNull();
});

it('loses and repeats nothing when balls are bowled during the replay', async () => {
  const bowling = (async () => { for (let i = 0; i < 40; i++) await save(); })();
  const fans: Awaited<ReturnType<typeof fan>>[] = [];
  for (let i = 0; i < 20; i++) fans.push(await fan('matchId=demo&since=0'));
  await bowling;
  const last = await save();
  for (const f of fans) await expect.poll(f.seqs).toEqual(range(1, last.seq));
});

it('sends balls in order when many are bowled at once', async () => {
  const f = await fan('matchId=demo');
  const balls = await Promise.all(range(1, 30).map(save));
  const first = Math.min(...balls.map((b) => b.seq));
  await expect.poll(f.seqs).toEqual(range(first, first + 29));
});

it('catches up after losing its database connection', async () => {
  const f = await fan('matchId=demo');
  const a = await save();
  await expect.poll(f.seqs).toEqual([a.seq]);
  const { rowCount } = await pool.query(
    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = current_database() AND query LIKE 'LISTEN%'");
  expect(rowCount).toBe(1);
  const b = await save();
  await expect.poll(f.seqs, { timeout: 4000 }).toEqual([a.seq, b.seq]);
});

it('sends balls to fans on two servers', async () => {
  const other = createServer();
  const otherHub = await createHub(pool, other, databaseUrl);
  await new Promise<void>((resolve) => other.listen(0, resolve));
  const fans = [await fan('matchId=demo'), await fan('matchId=demo', other)];
  const ball = await save();
  for (const f of fans) await expect.poll(f.seqs).toEqual([ball.seq]);
  otherHub.close();
  other.close();
});

it('starts at the next ball when since is missing or in the future', async () => {
  const fans = [await fan('matchId=demo'), await fan('matchId=demo&since=999999999')];
  const ball = await save();
  for (const f of fans) await expect.poll(f.seqs).toEqual([ball.seq]);
});

it('sends the new leaderboard when an over with predictions ends', async () => {
  const { rows: [user] } = await pool.query(
    "INSERT INTO users (email, name, password_hash) VALUES ('p@example.com', 'Priya', 'x') RETURNING id");
  await bowlOver();
  const { predictionWindow } = (await getMatch(pool, 'demo'))!;
  expect(await predict(pool, 'demo', user.id, { ...predictionWindow!, bucket: '6-10' })).toMatchObject({ points: null });
  const f = await fan('matchId=demo');
  await bowlOver();
  // An innings that has just ended sends its summary last.
  await expect.poll(() => f.balls.findLast((b) => (b.type as string) !== 'summary')).toMatchObject({
    type: 'leaderboard', leaderboard: [{ name: 'Priya', predictions: 1 }],
    thisMatch: { round: f.balls.findLast((b) => b.type === 'ball')!.round, leaderboard: [{ name: 'Priya', predictions: 1 }] },
  });
});

const event = (body: { type: string; matchId: string }) => inTransaction(pool, (tx) => notify(tx, body));
const said = (id: string) => ({ type: 'chat', matchId: 'demo', message: { id, userId: '1', name: 'A', text: `go ${id}`, at: 0 } });

it('replays from memory, without asking the database', async () => {
  const from = (await save()).seq;
  for (let i = 0; i < 4; i++) await save();
  const watcher = await fan(`matchId=demo&since=${from}`);
  await expect.poll(watcher.seqs).toEqual(range(from + 1, from + 4));
  const query = vi.spyOn(pool, 'query');
  const f = await fan(`matchId=demo&since=${from}`);
  await expect.poll(f.seqs).toEqual(range(from + 1, from + 4));
  expect(query).not.toHaveBeenCalled();
  query.mockRestore();
});

it('sends chat in groups, and leaves out a message taken down while it waited', async () => {
  const f = await fan('matchId=demo');
  await Promise.all([1, 2, 3].map((n) => event(said(`${n}`))));
  await event({ type: 'chat-removed', matchId: 'demo', id: '2' } as { type: string; matchId: string });
  await expect.poll(() => (f.balls as unknown as { type: string }[]).filter((m) => m.type === 'chats').length).toBe(1);
  const [group] = (f.balls as unknown as { type: string; messages?: { id: string }[] }[]).filter((m) => m.type === 'chats');
  expect(group!.messages!.map((m) => m.id).sort()).toEqual(['1', '3']);
});

it('sends only the newest of a crowd of messages in one group', async () => {
  const f = await fan('matchId=demo');
  for (let n = 1; n <= 30; n++) await event(said(`${n}`));
  await expect.poll(() => JSON.stringify(f.balls)).toContain('go 30');
  const groups = (f.balls as unknown as { messages?: unknown[] }[]).flatMap((m) => (m.messages ? [m.messages.length] : []));
  expect(Math.max(...groups)).toBeLessThanOrEqual(20);
});

it('asks a large room to come back more spread out, and a small one not at all', async () => {
  const other = createServer();
  const small = await createHub(pool, other, databaseUrl, undefined, 2);
  await new Promise<void>((resolve) => other.listen(0, resolve));
  const fans: Awaited<ReturnType<typeof fan>>[] = [];
  for (let i = 0; i < 3; i++) fans.push(await fan('matchId=demo', other));
  await expect.poll(() => fans[2]!.balls).toContainEqual({ type: 'crowd', spreadMs: 6 });
  expect(fans[0]!.balls).toEqual([]);
  small.close();
  other.close();
});

it('refuses an unknown match, a bad since and any other path', async () => {
  await expect(fan('matchId=none')).rejects.toThrow('404');
  await expect(fan('since=0')).rejects.toThrow('404');
  await expect(fan('matchId=demo&since=abc')).rejects.toThrow('400');
  await expect(fan('matchId=demo&since=-1')).rejects.toThrow('400');
});
