import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { bowl, seedDemoMatch } from '../src/matches.js';
import { hasStarted, nextOver, pointsFor } from '../src/predictions.js';
import { newMatch } from '../src/scoring.js';
import type { Outcome } from '../src/simulator.js';
import { TEAMS } from '../src/teams.js';
import { createApi, pool, resetDatabase, signup } from './helpers.js';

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
  it('offers the next over, then the next innings, then the next match', () => {
    const s = newMatch(TEAMS, 20);
    expect(nextOver(s)).toEqual({ innings: 1, over: 0 });
    expect(nextOver({ ...s, ballsInOver: 1 })).toEqual({ innings: 1, over: 1 });
    const last = { ...s, legalBalls: 115, ballsInOver: 1 };
    expect(nextOver(last)).toEqual({ innings: 2, over: 0 });
    expect(nextOver({ ...last, innings: 2 })).toEqual({ round: 2, innings: 1, over: 0 });
  });
});

const api = createApi();
const fans: { Authorization: string }[] = [];

beforeAll(async () => {
  await resetDatabase();
  for (const name of ['Asha', 'Bilal', 'Chitra']) fans.push(await signup(api, name));
});
beforeEach(async () => {
  await pool.query('TRUNCATE predictions, balls, matches CASCADE');
  await seedDemoMatch(pool, 2);
});
afterAll(() => pool.end());

const guess = (fan: number, bucket: string, over = 0, innings = 1) =>
  api.post('/api/matches/demo/predictions').set(fans[fan]!).send({ innings, over, bucket });
const bowlAll = async (...outcomes: Outcome[]) => { for (const o of outcomes) await bowl(pool, 'demo', 3, o); };
const table = async () => (await api.get('/api/matches/demo/leaderboard')).body.leaderboard as { name: string; points: number; rank: number }[];
const mine = async (fan: number) =>
  (await api.get('/api/matches/demo/predictions').set(fans[fan]!)).body.predictions;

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
  it('takes a guess for the next match during the last over, and scores it there', async () => {
    const overOf = (o: Outcome) => bowlAll(o, o, o, o, o, o);
    await overOf('dot'); await overOf('dot'); // first innings: 0
    await overOf('dot'); // the chase needs 1
    await bowlAll('dot'); // the last over of the match has started
    const window = (await api.get('/api/matches/demo')).body.match.predictionWindow;
    expect(window).toEqual({ round: 2, innings: 1, over: 0 });
    expect((await guess(0, '0-5')).status).toBe(201);
    expect((await mine(0))[0]).toMatchObject({ round: 2, innings: 1, over: 0, points: null });
    expect((await guess(1, '0-5', 1)).body.code).toBe('locked'); // this match's last over is still closed
    await bowlAll('dot', 'dot', 'dot', 'dot', 'dot');
    expect((await api.get('/api/matches/demo')).body.match).toMatchObject({ round: 2, lastResult: 'Match tied' });
    await overOf('dot');
    expect((await mine(0))[0].points).toBe(10);
  });
  it('has no last result during the first match', async () => {
    expect((await api.get('/api/matches/demo')).body.match.lastResult).toBeNull();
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
  it('shows how fans guessed an over only once it has started', async () => {
    const split = async () => (await api.get('/api/matches/demo/predictions/split')).body.split;
    expect(await split()).toBeNull();
    await guess(0, '0-5');
    await guess(1, '6-10');
    await guess(2, '6-10');
    await guess(0, '11+', 1);
    expect(await split()).toBeNull();
    await bowlAll('dot');
    expect(await split()).toEqual({ innings: 1, over: 0, counts: { '0-5': 1, '6-10': 2 } });
    await bowlAll('dot', 'dot', 'dot', 'dot', 'dot'); // the over is done, and the next one is still open
    expect((await split()).over).toBe(0);
  });
  it('tells a fan below the top 50 where they stand', async () => {
    const own = async () => (await api.get('/api/matches/demo/leaderboard/me').set(fans[0]!)).body.row;
    expect(await own()).toBeNull(); // no guess yet
    // 60 fans who all did better, written straight in so that passwords are not hashed 60 times
    await pool.query(`WITH others AS (INSERT INTO users (email, name, password_hash)
        SELECT 'crowd' || n || '@example.com', 'Crowd ' || n, 'x' FROM generate_series(1, 60) n RETURNING id)
      INSERT INTO predictions (match_id, user_id, round, innings, over_no, bucket, points)
      SELECT 'demo', id, 1, 1, 0, '0-5', 10 FROM others`);
    await guess(0, '11+');
    expect((await table()).map((r) => r.name)).not.toContain('Asha');
    expect(await own()).toMatchObject({ name: 'Asha', rank: 61, points: 0, predictions: 1 });
    expect((await api.get('/api/matches/demo/leaderboard/me')).status).toBe(401);
    expect((await api.get('/api/matches/none/leaderboard/me').set(fans[0]!)).status).toBe(404);
    await pool.query("DELETE FROM predictions; DELETE FROM users WHERE email LIKE 'crowd%'");
  });
  it('keeps a board for the match being played, beside the one for all time', async () => {
    const get = async (path: string, fan = 0) => (await api.get(`/api/matches/demo/leaderboard${path}`).set(fans[fan]!)).body;
    const points = (rows: { name: string; points: number }[]) => rows.map((r) => [r.name, r.points]);
    await pool.query('TRUNCATE predictions, balls, matches CASCADE');
    await seedDemoMatch(pool, 1);
    await guess(0, '0-5');
    await bowlAll(...Array<Outcome>(6).fill('dot')); // first innings, and Asha is right
    await guess(1, '0-5', 0, 2);
    await bowlAll('dot', 'dot', 'dot', 'dot', 'dot', 'dot');
    // The last points of a match show until the next one starts, although the match state has moved on.
    const [asha, second] = (await table()).map((r) => r.name);
    expect(await get('?match=current')).toMatchObject({ round: 1, leaderboard: [{ name: asha, points: 10 }, { name: second, points: 10 }] });

    await bowlAll('dot');
    expect(await get('?match=current')).toEqual({ round: 2, leaderboard: [] });
    expect((await get('/me?match=current')).row).toBeNull();
    await bowlAll('dot', 'dot', 'dot', 'dot', 'dot');
    await guess(1, '11+', 0, 2);
    expect(points((await get('?match=current')).leaderboard)).toEqual([[second, 0]]);
    expect((await get('/me?match=current', 1)).row).toMatchObject({ rank: 1, points: 0, predictions: 1 });
    // With no option the answer is as the brief asks: one list, of every match.
    const all = await get('');
    expect(Object.keys(all)).toEqual(['leaderboard']);
    expect(points(all.leaderboard)).toEqual([[asha, 10], [second, 10]]);
    expect((await get('/me', 1)).row).toMatchObject({ points: 10, predictions: 2 });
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
