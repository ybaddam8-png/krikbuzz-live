import express, { type NextFunction, type Request, type Response } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { checkLogin, createFan, createToken, requireAuth } from './auth.js';
import { ballsSince, getMatch, listMatches, type LiveBall } from './matches.js';
import { OUTCOMES, type Outcome } from './simulator.js';

const email = z.string().trim().toLowerCase().max(254).pipe(z.email());
// The upper limit stops someone sending a huge password to keep the server busy.
const Signup = z.object({ email, password: z.string().min(6).max(200), name: z.string().trim().min(1).max(60) });
const Login = z.object({ email, password: z.string().max(200) });
const Since = z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).default(0);
const Simulate = z.object({ outcome: z.enum(OUTCOMES).optional() });

export interface AppOptions {
  pool: pg.Pool;
  jwtSecret: string;
  /** Bowl one ball and send it to the fans. Returns null if there is no such match. */
  bowlBall: (matchId: string, outcome?: Outcome) => Promise<LiveBall | null>;
}

export function createApp({ pool, jwtSecret, bowlBall }: AppOptions) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '10kb' }));

  app.get('/api/health', (_req, res) => {
    // The load test compares clocks with this header.
    res.set('X-Server-Time', String(Date.now())).json({ status: 'ok' });
  });

  app.post('/api/auth/signup', async (req, res) => {
    const body = Signup.parse(req.body);
    const user = await createFan(pool, body.email, body.password, body.name);
    if (!user) return void res.status(409).json({ error: 'That email already has an account' });
    res.status(201).json({ token: createToken(user, jwtSecret), user });
  });

  app.post('/api/auth/login', async (req, res) => {
    const body = Login.parse(req.body);
    const user = await checkLogin(pool, body.email, body.password);
    if (!user) return void res.status(401).json({ error: 'Wrong email or password' });
    res.json({ token: createToken(user, jwtSecret), user });
  });

  app.get('/api/matches', async (_req, res) => { res.json({ matches: await listMatches(pool) }); });

  app.get('/api/matches/:id', async (req, res) => {
    const match = await getMatch(pool, req.params.id);
    if (!match) return void notFound(res);
    res.json({ match });
  });

  app.get('/api/matches/:id/balls', async (req, res) => {
    const since = Since.parse(req.query.since);
    const { rowCount } = await pool.query('SELECT 1 FROM matches WHERE id = $1', [req.params.id]);
    if (!rowCount) return void notFound(res);
    res.json({ balls: await ballsSince(pool, req.params.id, since) });
  });

  app.post('/api/matches/:id/simulate', requireAuth(pool, jwtSecret, 'admin'), async (req, res) => {
    const { outcome } = Simulate.parse(req.body ?? {});
    const ball = await bowlBall(String(req.params.id), outcome);
    if (!ball) return void notFound(res);
    res.status(201).json({ ball });
  });

  app.use('/api', (_req, res) => { res.status(404).json({ error: 'No such endpoint' }); });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof z.ZodError) {
      const issue = err.issues[0]!;
      return void res.status(400).json({ error: [issue.path.join('.'), issue.message].filter(Boolean).join(': ') });
    }
    // Express sets a 4xx status on broken or oversized JSON.
    const status = (err as { status?: number }).status ?? 500;
    if (status < 500) return void res.status(status).json({ error: 'The request could not be read' });
    console.error(err);
    res.status(500).json({ error: 'Something went wrong on our side' });
  });

  return app;
}

const notFound = (res: Response) => res.status(404).json({ error: 'No such match' });
