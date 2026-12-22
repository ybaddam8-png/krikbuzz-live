import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { createPool, migrate } from '../src/db.js';
import { bowl, seedDemoMatch } from '../src/matches.js';
import { hasStarted, nextOver, pointsFor } from '../src/predictions.js';
import { newMatch } from '../src/scoring.js';
import type { Outcome } from '../src/simulator.js';
import { TEAMS } from '../src/teams.js';

describe('rules', () => {
  it('gives 10 for the right bucket, 3 for a neighbour and 0 otherwise', () => {
    const points = (runs: number) => [pointsFor('0-5', runs), pointsFor('6-10', runs), pointsFor('11+', runs)];
    expect(points(0)).toEqual([10, 3, 0]);
    expect(points(5)).toEqual([10, 3, 0]);
    expect(points(6)).toEqual([3, 10, 3]);
    expect(points(10)).toEqual([3, 10, 3]);
    expect(points(11)).toEqual([0, 3, 10]);
    expect(points(36)).toEqual([0, 3, 10]);
  });
  it('locks an over from its first delivery, even a wide', () => {
    const between = { ...newMatch(TEAMS, 20), legalBalls: 12 };
    expect(hasStarted(between, 1, 1)).toBe(true);
    expect(hasStarted(between, 1, 2)).toBe(false);
    expect(hasStarted({ ...between, ballsInOver: 1 }, 1, 2)).toBe(true);
    expect(hasStarted(between, 2, 0)).toBe(false);
    expect(hasStarted({ ...between, innings: 2 }, 1, 19)).toBe(true);
  });
  it('offers the next over, then the next innings, then nothing', () => {
    const s = newMatch(TEAMS, 20);
    expect(nextOver(s)).toEqual({ innings: 1, over: 0 });
    expect(nextOver({ ...s, ballsInOver: 1 })).toEqual({ innings: 1, over: 1 });
    const last = { ...s, legalBalls: 115, ballsInOver: 1 };
    expect(nextOver(last)).toEqual({ innings: 2, over: 0 });
    expect(nextOver({ ...last, innings: 2 })).toBeNull();
  });
});

const pool = createPool(process.env.TEST_DATABASE_URL!);
const api = request(createApp({ pool, jwtSecret: 'x'.repeat(32), bowlBall: (id, o) => bowl(pool, id, 3, o) }));
const tokens: string[] = [];

beforeAll(async () => {
  await pool.query('DROP TABLE IF EXISTS predictions, balls, matches, users CASCADE');
  await migrate(pool);
  for (const name of ['Asha', 'Bilal', 'Chitra']) {
    const res = await api.post('/api/auth/signup').send({ email: `${name}@example.com`, password: 'secret1', name });
    tokens.push(res.body.token);
  }
});
beforeEach(async () => {
  await pool.query('TRUNCATE predictions, balls, matches CASCADE');
  await seedDemoMatch(pool, 2);
});
afterAll(() => pool.end());

const guess = (fan: number, bucket: string, over = 0, innings = 1) =>
  api.post('/api/matches/demo/predictions').set({ Authorization: `Bearer ${tokens[fan]}` }).send({ innings, over, bucket });
const bowlAll = async (...outcomes: Outcome[]) => { for (const o of outcomes) await bowl(pool, 'demo', 3, o); };
const table = async () => (await api.get('/api/matches/demo/leaderboard')).body.leaderboard as { name: string; points: number; rank: number }[];
const mine = async (fan: number) =>
  (await api.get('/api/matches/demo/predictions').set({ Authorization: `Bearer ${tokens[fan]}` })).body.predictions;

describe('api', () => {
  it('scores an over, extras included, and ranks the fans', async () => {
    expect((await guess(0, '0-5')).status).toBe(201);
    await guess(1, '6-10');
    await guess(2, '11+');
    expect((await table()).map((r) => r.points)).toEqual([0, 0, 0]);
    // 4 + 6 + a wide = 11
    await bowlAll('four', 'six', 'wide', 'dot', 'dot', 'dot');
    expect((await mine(0))[0].points).toBeNull();
    await bowlAll('dot');
    expect((await table()).map((r) => [r.rank, r.name, r.points])).toEqual([[1, 'Chitra', 10], [2, 'Bilal', 3], [3, 'Asha', 0]]);
  });
  it('rejects a second guess for the same over, even when sent together', async () => {
    const results = await Promise.all(Array.from({ length: 8 }, () => guess(0, '0-5')));
    expect(results.map((r) => r.status).sort()).toEqual([201, ...Array(7).fill(409)]);
    expect((await guess(0, '11+')).body.code).toBe('duplicate');
    expect((await guess(0, '11+', 1)).status).toBe(201);
  });
  it('locks the over at its first ball', async () => {
    await bowlAll('wide');
    expect((await guess(0, '0-5')).body.code).toBe('locked');
    expect((await api.get('/api/matches/demo')).body.match.predictionWindow).toEqual({ innings: 1, over: 1 });
  });
  it('makes a guess wait for a ball that is being saved, then refuses it', async () => {
    const tx = await pool.connect();
    await tx.query('BEGIN');
    await tx.query("SELECT 1 FROM matches WHERE id = 'demo' FOR UPDATE");
    await tx.query("UPDATE matches SET state = jsonb_set(state, '{ballsInOver}', '1')");
    const late = guess(0, '0-5').then((res) => res.body.code);
    await new Promise((r) => setTimeout(r, 150)); // the guess arrives before the ball is committed
    await tx.query('COMMIT');
    tx.release();
    expect(await late).toBe('locked');
  });
  it('scores an over cut short, and gives 0 for an over never bowled', async () => {
    await pool.query('TRUNCATE predictions, balls, matches CASCADE');
    await seedDemoMatch(pool, 3);
    await guess(0, '0-5', 1);
    await guess(0, '0-5', 2);
    await bowlAll(...Array<Outcome>(10).fill('wicket')); // all out after 1.4 overs
    expect((await mine(0)).map((p: { over: number; points: number }) => [p.over, p.points])).toEqual([[2, 0], [1, 10]]);
  });
  it('rejects bad input and strangers', async () => {
    expect((await guess(0, '7-9')).status).toBe(400);
    expect((await guess(0, '0-5', 2)).status).toBe(400);
    expect((await guess(0, '0-5', -1)).status).toBe(400);
    expect((await guess(0, '0-5', 0, 3)).status).toBe(400);
    expect((await api.post('/api/matches/demo/predictions').send({ innings: 1, over: 0, bucket: '0-5' })).status).toBe(401);
    expect((await api.get('/api/matches/none/leaderboard')).status).toBe(404);
  });
});
