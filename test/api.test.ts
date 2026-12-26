import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import jwt from 'jsonwebtoken';
import pg, { type PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';
import { seedUser } from '../src/auth.js';
import { createPool, inTransaction } from '../src/db.js';
import { bowl, seedDemoMatch } from '../src/matches.js';
import { applyBall, type BallEvent } from '../src/scoring.js';
import { nextDelivery, rngFor } from '../src/simulator.js';
import { startTicker } from '../src/ticker.js';
import { createApi, databaseUrl as url, pool, resetDatabase, secret, signup } from './helpers.js';

const api = createApi(null, 2);
let admin: string;
let fan: string;

beforeAll(async () => {
  await resetDatabase();
  await seedDemoMatch(pool, 1);
  await seedUser(pool, 'admin@krikbuzz.test', 'admin-password', 'Admin', 'admin');
  admin = (await api.post('/api/auth/login').send({ email: 'admin@krikbuzz.test', password: 'admin-password' })).body.token;
  fan = (await api.post('/api/auth/signup').send({ email: 'Fan@Example.com', password: 'secret1', name: 'Asha' })).body.token;
});
afterAll(() => pool.end());

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
const simulate = (token: string, body: object = {}) => api.post('/api/matches/demo/simulate').set(bearer(token)).send(body);

it('reports health', async () => {
  const res = await api.get('/api/health');
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ status: 'ok' });
});

describe('auth', () => {
  it('logs in with any letter case and never returns the password hash', async () => {
    const res = await api.post('/api/auth/login').send({ email: 'FAN@example.com', password: 'secret1' });
    expect(res.status).toBe(200);
    expect(res.body.token).toBeTypeOf('string');
    expect(res.body.user).toEqual({ id: expect.any(String), email: 'fan@example.com', name: 'Asha', role: 'fan' });
  });
  it('ignores a role sent at signup', async () => {
    const res = await api.post('/api/auth/signup').send({ email: 'sly@example.com', password: 'secret1', name: 'Sly', role: 'admin' });
    expect(res.status).toBe(201);
    expect(res.body.user.role).toBe('fan');
    expect((await simulate(res.body.token)).status).toBe(403);
  });
  it('makes a new demo fan on every tap, who can predict, until the limit', async () => {
    const tap = () => api.post('/api/auth/demo').send({});
    const [a, b] = [(await tap()).body, (await tap()).body];
    expect(a.user.role).toBe('fan');
    expect(b.user.id).not.toBe(a.user.id);
    for (const { token } of [a, b]) {
      const guess = await api.post('/api/matches/demo/predictions').set(bearer(token)).send({ innings: 2, over: 0, bucket: '0-5' });
      expect(guess.status).toBe(201);
    }
    for (let i = 2; i < 60; i++) expect((await tap()).status).toBe(201);
    expect((await tap()).status).toBe(429);
    expect((await api.post('/api/auth/signup').send({ email: 'late@example.com', password: 'secret1', name: 'Late' })).status).toBe(201);
    await pool.query(`UPDATE users SET created_at = now() - interval '11 minutes' WHERE id = $1`, [a.user.id]);
    expect((await tap()).status).toBe(201);
  });
  it('rejects a taken email, a bad body and a wrong login', async () => {
    const signup = (body: object) => api.post('/api/auth/signup').send(body);
    expect((await signup({ email: 'fan@example.com', password: 'secret1', name: 'X' })).status).toBe(409);
    expect((await signup({ email: 'nope', password: 'secret1', name: 'X' })).status).toBe(400);
    expect((await signup({ email: 'a@b.co', password: '123', name: 'X' })).status).toBe(400);
    expect((await api.post('/api/auth/login').send({ email: 'fan@example.com', password: 'wrong' })).status).toBe(401);
    expect((await api.post('/api/auth/login').send({ email: 'ghost@example.com', password: 'wrong' })).status).toBe(401);
    expect((await api.post('/api/auth/login').type('json').send('{oops')).status).toBe(400);
  });
  it('stops password guessing, without locking the owner out from elsewhere', async () => {
    const login = (password: string, ip: string, email = 'fan@example.com') =>
      api.post('/api/auth/login').set('X-Forwarded-For', ip).send({ email, password });
    for (let i = 0; i < 10; i++) expect((await login('wrong', `1.1.1.1:${5000 + i}`)).status).toBe(401);
    // Azure adds the port, which changes with every connection, and the guesser cannot fake the last address.
    const res = await login('secret1', '9.9.9.9, 1.1.1.1:6000');
    expect(res.status).toBe(429);
    expect(res.headers['retry-after']).toBe('600');
    expect((await login('secret1', '2.2.2.2:1')).status).toBe(200);
  });
  it('counts only failed logins', async () => {
    for (let i = 0; i < 15; i++) {
      expect((await api.post('/api/auth/login').set('X-Forwarded-For', '3.3.3.3').send({ email: 'fan@example.com', password: 'secret1' })).status).toBe(200);
    }
  });
  it('limits guesses that arrive all at once', async () => {
    const results = await Promise.all(Array.from({ length: 80 }, () =>
      api.post('/api/auth/login').set('X-Forwarded-For', '4.4.4.4').send({ email: 'fan@example.com', password: 'wrong' })));
    expect(results.filter((r) => r.status === 401).length).toBeLessThanOrEqual(50);
  });
  it('refuses missing, forged, unsigned and expired tokens', async () => {
    expect((await api.post('/api/matches/demo/simulate')).status).toBe(401);
    const payload = { role: 'admin' };
    const bad = [
      'rubbish',
      jwt.sign(payload, 'some-other-secret', { subject: '1' }),
      jwt.sign(payload, '', { subject: '1', algorithm: 'none' }),
      jwt.sign(payload, secret, { subject: '1', expiresIn: -1 }),
    ];
    for (const token of bad) expect((await simulate(token)).status).toBe(401);
  });
  it('lets only an admin simulate', async () => {
    expect((await simulate(fan)).status).toBe(403);
    const res = await simulate(admin);
    expect(res.status).toBe(201);
    expect(res.body.ball.type).toBe('ball');
  });
  it('never lets an admin choose what happens', async () => {
    for (let i = 0; i < 5; i++) {
      const { rows: [match] } = await pool.query(`SELECT state, seed FROM matches WHERE id = 'demo'`);
      const due = nextDelivery(match.state, rngFor(match.seed, match.state.lastSeq + 1));
      const { ball } = (await simulate(admin, { outcome: 'wicket' })).body;
      expect(ball).toMatchObject(applyBall(match.state, 'demo', due).event);
    }
  });
});

it('tells the browser to run only our own scripts and never frame the page', async () => {
  const { headers } = await api.get('/api/health');
  const inline = /<script>(.*?)<\/script>/s.exec(readFileSync('web/index.html', 'utf8'))![1]!;
  expect(headers['content-security-policy']).toContain(`script-src 'self' 'sha256-${createHash('sha256').update(inline).digest('base64')}'`);
  expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(headers['referrer-policy']).toBe('no-referrer');
  expect(headers['strict-transport-security']).toContain('max-age=');
});

describe('live feed', () => {
  it('compresses a long ball history for clients that accept it', async () => {
    for (let i = 0; i < 6; i++) await bowl(pool, 'demo', 2);
    const res = await api.get('/api/matches/demo/balls').set('Accept-Encoding', 'gzip');
    expect(res.headers['content-encoding']).toBe('gzip');
    expect(res.body.balls.length).toBeGreaterThanOrEqual(6);
  });
  it('returns every ball after since, in order', async () => {
    for (let i = 0; i < 4; i++) await bowl(pool, 'demo', 2);
    const all = (await api.get('/api/matches/demo/balls')).body.balls as BallEvent[];
    const after = (await api.get(`/api/matches/demo/balls?since=${all[1]!.seq}`)).body.balls;
    expect(after).toEqual(all.slice(2));
  });
  it('gives each ball its own seq when many are bowled at once', async () => {
    const before = (await api.get('/api/matches')).body.matches[0].lastSeq;
    const balls = await Promise.all(Array.from({ length: 40 }, () => bowl(pool, 'demo', 1000)));
    expect(balls.map((b) => b!.seq).sort((a, b) => a - b)).toEqual(Array.from({ length: 40 }, (_, i) => before + 1 + i));
  });
  it('shows a scorecard that agrees with the score', async () => {
    while ((await bowl(pool, 'demo', 1000))!.matchComplete); // a new match with no balls yet has its own test
    const { match } = (await api.get('/api/matches/demo')).body;
    for (const inn of match.scorecard) {
      const bat = inn.batting.reduce((n: number, b: { runs: number }) => n + b.runs, 0);
      expect(bat + inn.extras).toBe(inn.score.runs);
    }
    expect(match.scorecard.at(-1).score).toEqual(match.score);
    const [first] = (await api.get(`/api/matches/demo/balls?since=${match.firstSeq - 1}`)).body.balls;
    expect(first).toMatchObject({ round: match.round, innings: 1, over: 0 });
  });
  it('keeps only recent matches', async () => {
    while ((await bowl(pool, 'demo', 2))!.matchComplete === false);
    const { rows } = await pool.query("SELECT count(DISTINCT round)::int AS n FROM balls WHERE match_id = 'demo'");
    expect(rows[0].n).toBe(1); // the finished match; the next one has no balls yet
    const { match } = (await api.get('/api/matches/demo')).body;
    expect(match).toMatchObject({ firstSeq: match.lastSeq + 1, score: { runs: 0, wickets: 0 } });
  });
  it('rejects a bad since and an unknown match', async () => {
    expect((await api.get('/api/matches/demo/balls?since=abc')).status).toBe(400);
    expect((await api.get('/api/matches/demo/balls?since=-1')).status).toBe(400);
    expect((await api.get('/api/matches/none/balls')).status).toBe(404);
    expect((await api.get('/api/matches/none')).status).toBe(404);
    expect((await api.get('/api/nothing')).status).toBe(404);
  });
});

/** A ticker that stops when its test ends, however it ends. One left running would fail every test after it. */
function ticker(intervalMs: number, bowlOne: (dueAt: number) => Promise<unknown>) {
  const stop = startTicker(url, intervalMs, bowlOne);
  onTestFinished(stop);
  return stop;
}
/** Another server's connection, which holds the lock until its test ends or a ticker cuts it off. */
async function holdLock() {
  const server = new pg.Client({ connectionString: url });
  server.on('error', () => {});
  onTestFinished(() => server.end());
  await server.connect();
  await server.query('SELECT pg_advisory_lock(7265001)');
}

it('runs one ticker at a time: a new server takes over, and the old one takes back if it stops', async () => {
  const beats: string[] = [];
  // Real balls, because a waiting server cuts off a leader that saves none for two beats. GitHub's machine can
  // stand still for 0.2 s, so a beat is longer than that.
  const start = (name: string) => ticker(300, async () => { await bowl(pool, 'demo', 3); beats.push(name); });
  const stopA = start('a');
  await expect.poll(() => beats.length).toBeGreaterThan(2);
  const stopB = start('b');
  await expect.poll(() => beats.filter((name) => name === 'b').length).toBeGreaterThan(5);
  expect(beats.join('')).toMatch(/^a+b+$/); // never both
  await stopB();
  await expect.poll(() => beats.at(-1)).toBe('a');
  expect(beats.join('')).toMatch(/^a+b+a+$/);
  await stopA();
});
// Seen live on 25 December: a deploy paused the match for 14.7 seconds.
it('keeps the beat while a new server takes over, so a deploy does not pause the match', async () => {
  const at: number[] = [];
  const start = () => ticker(600, async (due) => at.push((await bowl(pool, 'demo', 3, undefined, due))!.at));
  const stopOld = start();
  await expect.poll(() => at.length).toBe(2);
  const stopNew = start();
  await expect.poll(() => at.length).toBe(4);
  await stopOld(); // gone, as the host does once the new one answers
  await expect.poll(() => at.length).toBe(6);
  await stopNew();
  const gaps = at.slice(1).map((t, i) => t - at[i]!);
  for (const gap of gaps) { expect(gap).toBeGreaterThan(550); expect(gap).toBeLessThan(800); }
});

// Seen live on 24 December: the match froze for good, though the site and the database still answered.
describe('the ticker never stops for good', () => {
  const quiet = () => vi.spyOn(console, 'error').mockImplementation(() => {});
  it('bowls the next ball when one never finishes', async () => {
    const log = quiet();
    let calls = 0;
    const stop = ticker(40, () => (++calls === 2 ? new Promise(() => {}) : Promise.resolve()));
    await expect.poll(() => calls).toBeGreaterThan(4);
    await stop();
    expect(log).toHaveBeenCalledWith('ball skipped, will retry:', expect.stringContaining('took too long'));
  });
  it('takes over from a server that holds the lock but has stopped bowling', async () => {
    const log = quiet();
    await holdLock();
    await pool.query("UPDATE balls SET created_at = now() - interval '1 minute'");
    let calls = 0;
    const stop = ticker(40, async () => calls++);
    await expect.poll(() => calls).toBeGreaterThan(2);
    await stop();
    expect(log).toHaveBeenCalledWith(expect.stringContaining('taking over'));
  });
  it('waits two beats, not four, for a server that vanished without freeing the lock', async () => {
    quiet();
    await holdLock();
    await bowl(pool, 'demo', 3);
    const from = Date.now();
    let first = 0;
    const stop = ticker(600, async () => { first ||= Date.now(); });
    await expect.poll(() => first).toBeGreaterThan(0);
    await stop();
    expect(first - from).toBeLessThan(600 * 3.2);
  });
  it('leaves a leader alone while its balls keep coming', async () => {
    await holdLock();
    const bowling = setInterval(() => void bowl(pool, 'demo', 3), 50);
    let calls = 0;
    const stop = ticker(500, async () => calls++); // cuts off after 1 s, as GitHub's machine can pause for 0.2 s
    await new Promise((r) => setTimeout(r, 2500));
    clearInterval(bowling);
    await stop();
    expect(calls).toBe(0);
  });
  it('is not held up when the clock is set back', async () => {
    let calls = 0;
    const real = Date.now;
    const stop = ticker(40, async () => calls++);
    await expect.poll(() => calls).toBeGreaterThan(1);
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => real() - 3_600_000);
    const before = calls;
    await new Promise((r) => setTimeout(r, 500));
    clock.mockRestore();
    await stop();
    expect(calls).toBeGreaterThan(before + 3);
  });
  it('gives up on a query the database never answers', async () => {
    const short = createPool(url, 300);
    await expect(short.query('SELECT pg_sleep(5)')).rejects.toThrow(/timeout/i);
    expect((await short.query('SELECT 1 AS ok')).rows).toEqual([{ ok: 1 }]);
    await short.end();
  });
  // A restart of the database does this. It stopped the whole server when a ball was just being saved.
  it.each([
    ['between two queries', () => new Promise((r) => setTimeout(r, 600))], // longer than Postgres waits, so it hangs up
    ['during a query', (tx: PoolClient) => tx.query('SELECT pg_terminate_backend(pg_backend_pid())')],
  ])('lives on when the database closes a connection %s of a transaction', async (_when, work) => {
    const short = createPool(url, 300);
    await expect(inTransaction<unknown>(short, work)).rejects.toThrow();
    expect((await short.query('SELECT 1 AS ok')).rows).toEqual([{ ok: 1 }]);
    await short.end();
  });
});

// Seen live: about one ball in 600 was stored 0.4 to 0.5 seconds after its beat.
it('starts each ball before its time, so a slow save does not make it late', async () => {
  const slow = await pool.connect();
  await slow.query('BEGIN');
  await slow.query("SELECT 1 FROM matches WHERE id = 'demo' FOR UPDATE"); // the save has to wait
  setTimeout(() => void slow.query('COMMIT').then(() => slow.release()), 300);
  const due = Date.now() + 1000; // GitHub's machine can pause for 0.2 s, which must not fail this
  const ball = (await bowl(pool, 'demo', 3, undefined, due))!;
  expect(ball.at).toBe(due);
  expect(Date.now()).toBeGreaterThanOrEqual(due); // and it is not sent early
});
it('keeps the beat on the publish times, half a second after each start', async () => {
  const calls: { started: number; due: number }[] = [];
  const stop = ticker(1200, async (due) => calls.push({ started: Date.now(), due }));
  await expect.poll(() => calls.length).toBeGreaterThan(2);
  await stop();
  const early = calls.map((c) => c.due - c.started).sort((a, b) => a - b);
  expect(early[0]).toBeGreaterThan(0);
  expect(early[1]).toBeGreaterThan(400); // not the first, as GitHub's machine can stand still for 0.2 s
  expect([calls[1]!.due - calls[0]!.due, calls[2]!.due - calls[1]!.due]).toEqual([1200, 1200]);
});

describe('a rush of fans', () => {
  it('shares one reading of the match, in plain or compressed form', async () => {
    const api = createApi(null, 3, { freshMs: 60_000 });
    const first = (await api.get('/api/matches/demo')).body.match;
    await bowl(pool, 'demo', 3);
    const again = await api.get('/api/matches/demo');
    expect(again.headers['content-encoding']).toBe('gzip');
    expect(again.body.match).toEqual(first); // the same copy, not read again
    const plain = await api.get('/api/matches/demo').set('Accept-Encoding', 'identity');
    expect(plain.headers['content-encoding']).toBeUndefined();
    expect(plain.body.match).toEqual(first);
    expect((await api.get('/api/matches/none')).status).toBe(404);
    expect((await api.get('/api/matches/none/chat')).status).toBe(404);
  });
  it('switches off chat, then the crowd split, then Ask, and never the score', async () => {
    let level = 0;
    const api = createApi(null, 3, { busy: () => level });
    const fanOne = await signup(api, 'Rush');
    const status = async () => [
      (await api.post('/api/matches/demo/chat').set(fanOne).send({ text: 'go team' })).status,
      (await api.get('/api/matches/demo/predictions/split')).body.split === null,
      (await api.post('/api/matches/demo/ask').send({ question: 'score?' })).status,
      (await api.get('/api/matches/demo')).status,
    ];
    await bowl(pool, 'demo', 3);
    expect(await status()).toEqual([201, false, 200, 200]);
    level = 1;
    expect(await status()).toEqual([503, false, 200, 200]);
    level = 2;
    expect(await status()).toEqual([503, true, 200, 200]);
    level = 3;
    expect(await status()).toEqual([503, true, 503, 200]);
  });
});
