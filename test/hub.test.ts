import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createPool, migrate } from '../src/db.js';
import { createHub, type Hub } from '../src/hub.js';
import { bowl, getMatch, seedDemoMatch, type LiveBall } from '../src/matches.js';
import { predict } from '../src/predictions.js';

const pool = createPool(process.env.TEST_DATABASE_URL!);
let server: Server;
let hub: Hub;
const sockets: WebSocket[] = [];

const save = async () => (await bowl(pool, 'demo', 1000))!;

async function fan(query: string, on = server) {
  const { port } = on.address() as AddressInfo;
  const socket = new WebSocket(`ws://localhost:${port}/ws?${query}`);
  sockets.push(socket);
  const balls: LiveBall[] = [];
  socket.on('message', (data) => balls.push(JSON.parse(String(data))));
  await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
  return { socket, balls, seqs: () => balls.map((b) => b.seq) };
}
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

beforeAll(async () => {
  await pool.query('DROP TABLE IF EXISTS predictions, balls, matches, users CASCADE');
  await migrate(pool);
  await seedDemoMatch(pool, 20);
  for (let i = 0; i < 5; i++) await save();
  server = createServer();
  hub = await createHub(pool, server, process.env.TEST_DATABASE_URL!);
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

it('loses and repeats nothing when balls are bowled during the replay', async () => {
  const bowling = (async () => { for (let i = 0; i < 40; i++) await save(); })();
  const fans = [];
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
  const otherHub = await createHub(pool, other, process.env.TEST_DATABASE_URL!);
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
  while (!(await save()).overComplete);
  const { predictionWindow } = (await getMatch(pool, 'demo'))!;
  expect(await predict(pool, 'demo', user.id, { ...predictionWindow!, bucket: '6-10' })).toMatchObject({ points: null });
  const f = await fan('matchId=demo');
  while (!(await save()).overComplete);
  await expect.poll(() => f.balls.at(-1)).toMatchObject({ type: 'leaderboard', leaderboard: [{ name: 'Priya', predictions: 1 }] });
});

it('refuses an unknown match, a bad since and any other path', async () => {
  await expect(fan('matchId=none')).rejects.toThrow('404');
  await expect(fan('since=0')).rejects.toThrow('404');
  await expect(fan('matchId=demo&since=abc')).rejects.toThrow('400');
  await expect(fan('matchId=demo&since=-1')).rejects.toThrow('400');
});
