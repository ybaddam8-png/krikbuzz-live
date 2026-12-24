import { fileURLToPath } from 'node:url';
import compression from 'compression';
import express, { type NextFunction, type Request, type Response } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import type { createAsker } from './ask.js';
import { createCache, pack } from './cache.js';
import { checkLogin, createDemoFan, createFan, createLoginLimit, createToken, requireAuth } from './auth.js';
import { postMessage, recentMessages, reportMessage, type Moderator, type Verdict } from './chat.js';
import { screen } from './filter.js';
import { ballsSince, getMatch, listMatches, type LiveBall } from './matches.js';
import { BUCKETS, guessSplit, leaderboard, leaderboardRow, matchBoard, myPredictions, predict, roundNow } from './predictions.js';
import { pushKeys, subscribe, Subscription, Unsubscribe, unsubscribe } from './push.js';

const email = z.string().trim().toLowerCase().max(254).pipe(z.email());
// Characters that show nothing, or turn a line backwards. Joiners stay: emoji and Indian scripts need them.
const HIDDEN = /[\u00ad\u115f\u1160\u200b\u200e\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\u3164\ufeff\uffa0]/g;
/** Text other fans will see, so there has to be something to see. */
const visible = (max: number) => z.string().transform((s) => s.replace(HIDDEN, '').trim())
  .pipe(z.string().min(1).max(max).regex(/[\p{L}\p{N}\p{P}\p{S}]/u, 'Type something that can be seen'));
// The upper limit stops someone sending a huge password to keep the server busy.
const Signup = z.object({ email, password: z.string().min(6).max(200), name: visible(60) });
const Login = z.object({ email, password: z.string().max(200) });
const Since = z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).default(0);
const Guess = z.object({ innings: z.int().min(1).max(2), over: z.int().min(0), bucket: z.enum(BUCKETS) });
const Chat = z.object({ text: visible(300) });
const Question = z.object({
  question: z.string().trim().min(1).max(300), upto: z.int().min(0).optional(),
  before: z.array(z.string().max(600)).max(2).optional(), // the last question and answer, for "his"
});
const MessageId = z.string().regex(/^\d{1,15}$/, 'not a message id');

// Names are shown to everyone, and these would let a fan pose as the people running the site.
const STAFF_NAMES = /admin|moderator|krikbuzz|official/i;

const HELPLINE = "It sounds like you may be going through something hard. You don't have to face it alone: Tele-MANAS is free and open day and night on 14416.";

// What a fan is told when a message is not posted.
const REFUSED: Record<Exclude<Verdict, null> | 'too-fast' | 'muted', { status: number; error: string; retryAfter?: number }> = {
  abusive: { status: 422, error: 'That message breaks the chat rules' },
  contact: { status: 422, error: 'Links, email addresses and phone numbers are not allowed in chat' },
  'self-harm': { status: 422, error: `${HELPLINE} Your message was not posted.` },
  held: { status: 503, error: "We couldn't check that message just now. Simple cheers still go through, or try again in a minute." },
  'too-fast': { status: 429, error: 'Slow down: 5 messages every 10 seconds', retryAfter: 10 },
  muted: { status: 429, error: 'Several of your messages were blocked. Wait 2 minutes before chatting again.', retryAfter: 120 },
};

// The page may load and run only what this server sends. The hash allows the one small script in
// index.html that sets the theme before the first paint; a test fails if that script changes.
const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self' 'sha256-LFCOUusi/eGhRU89QXwZ5LQF0QguJwgH8mjTNiV6bnc='; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Strict-Transport-Security': 'max-age=31536000',
};

const WEB_DIR = fileURLToPath(new URL('./web', import.meta.url));

export interface AppOptions {
  pool: pg.Pool;
  jwtSecret: string;
  /** Bowl the next ball. Returns null if there is no such match. */
  bowlBall: (matchId: string) => Promise<LiveBall | null>;
  moderate: Moderator;
  ask: ReturnType<typeof createAsker>;
  /** How long a reply that is the same for everyone may be shared. 0 shares it only while it is being made. */
  freshMs?: number;
  /** Recent balls from memory, so a crowd of phones without a live connection costs no database reads. */
  recentBalls?: (matchId: string, since: number) => LiveBall[] | null;
  /** How many things are switched off because the server is too busy. See busy.ts. */
  busy?: () => number;
}

export function createApp({ pool, jwtSecret, bowlBall, moderate, ask, freshMs = 0, busy = () => 0, recentBalls }: AppOptions) {
  const app = express();
  const loggedIn = requireAuth(pool, jwtSecret);
  const matchExists = async (id: string) =>
    (await pool.query('SELECT 1 FROM matches WHERE id = $1', [id])).rowCount === 1;

  const loginLimit = createLoginLimit();
  const addressOf = (req: express.Request) => (req.ip ?? '').replace(/^([\d.]+|\[.*\]):\d+$/, '$1'); // Azure adds the port

  // Every fan who opens the page asks for these two, and all get the same answer.
  const sharedMatch = createCache(freshMs, async (id) => {
    const match = await getMatch(pool, id);
    return match && pack({ match });
  });
  const sharedChat = createCache(freshMs, async (id) =>
    (await matchExists(id)) ? pack({ messages: await recentMessages(pool, id) }) : null);
  const sendPacked = (req: express.Request, res: Response, body: Awaited<ReturnType<typeof pack>>) => {
    res.type('json').vary('Accept-Encoding');
    if (req.acceptsEncodings('gzip')) res.set('Content-Encoding', 'gzip').end(body.gzip);
    else res.end(body.json);
  };
  // In this order, and never the score: chat at level 1, the crowd split at 2, Ask at 3.
  const paused = (res: Response, what: string) =>
    void res.status(503).set('Retry-After', '30').json({ error: `${what} is paused while the match is very busy. The score is still live.` });

  app.disable('x-powered-by');
  // Azure's front door adds the fan's real address to the end of X-Forwarded-For.
  app.set('trust proxy', 1);
  app.use((_req, res, next) => { res.set(SECURITY_HEADERS); next(); });
  // The ball history and the page's code shrink to about a quarter, which matters on a phone.
  app.use(compression());
  app.use(express.json({ limit: '10kb' }));

  app.get('/api/health', (_req, res) => {
    // The load test compares clocks with this header.
    res.set('X-Server-Time', String(Date.now())).json({ status: 'ok' });
  });

  app.post('/api/auth/signup', async (req, res) => {
    const body = Signup.parse(req.body);
    // 'held' passes: signing up must not depend on the AI, and the rules in filter.ts have run by then.
    const verdict = await moderate(body.name, 'name');
    if (STAFF_NAMES.test(body.name) || (verdict && verdict !== 'held')) {
      return void res.status(400).json({ error: 'name: please choose another name' });
    }
    const user = await createFan(pool, body.email, body.password, body.name);
    if (!user) return void res.status(409).json({ error: 'That email already has an account' });
    res.status(201).json({ token: createToken(user, jwtSecret), user });
  });

  app.post('/api/auth/login', async (req, res) => {
    const body = Login.parse(req.body);
    const done = loginLimit(`${addressOf(req)} ${body.email}`);
    if (!done) return void res.status(429).set('Retry-After', '600').json({ error: 'Too many failed logins. Wait 10 minutes and try again.' });
    let user = null;
    try {
      user = await checkLogin(pool, body.email, body.password);
    } finally {
      done(user !== null);
    }
    if (!user) return void res.status(401).json({ error: 'Wrong email or password' });
    res.json({ token: createToken(user, jwtSecret), user });
  });

  app.post('/api/auth/demo', async (_req, res) => {
    const user = await createDemoFan(pool);
    if (!user) return void res.status(429).set('Retry-After', '600').json({ error: 'Too many demo fans right now. Create an account instead: any email works.' });
    res.status(201).json({ token: createToken(user, jwtSecret), user });
  });

  app.get('/api/matches', async (_req, res) => { res.json({ matches: await listMatches(pool) }); });

  app.get('/api/matches/:id', async (req, res) => {
    const body = await sharedMatch(req.params.id);
    if (!body) return void notFound(res);
    sendPacked(req, res, body);
  });

  app.get('/api/matches/:id/balls', async (req, res) => {
    const since = Since.parse(req.query.since);
    const held = recentBalls?.(req.params.id, since);
    if (held) return void res.json({ balls: held });
    if (!(await matchExists(req.params.id))) return void notFound(res);
    res.json({ balls: await ballsSince(pool, req.params.id, since) });
  });

  app.post('/api/matches/:id/predictions', loggedIn, async (req, res) => {
    const result = await predict(pool, String(req.params.id), res.locals.user.id, Guess.parse(req.body));
    switch (result) {
      case 'no-match': return void notFound(res);
      case 'no-over': return void res.status(400).json({ error: 'over: this match has no such over' });
      case 'locked': return void res.status(409).json({ code: result, error: 'That over has already started' });
      case 'duplicate': return void res.status(409).json({ code: result, error: 'You already predicted that over' });
      default: res.status(201).json({ prediction: result });
    }
  });

  app.get('/api/matches/:id/predictions', loggedIn, async (req, res) => {
    res.json({ predictions: await myPredictions(pool, String(req.params.id), res.locals.user.id) });
  });

  app.get('/api/matches/:id/predictions/split', async (req, res) => {
    if (!(await matchExists(req.params.id))) return void notFound(res);
    res.json({ split: busy() >= 2 ? null : await guessSplit(pool, req.params.id) });
  });

  // Every match so far, or with ?match=current only the one being played.
  app.get('/api/matches/:id/leaderboard', async (req, res) => {
    if (!(await matchExists(req.params.id))) return void notFound(res);
    if (req.query.match === 'current') return void res.json(await matchBoard(pool, req.params.id));
    res.json({ leaderboard: await leaderboard(pool, req.params.id) });
  });

  // Apart from the list, because the list is sent to every fan at once.
  app.get('/api/matches/:id/leaderboard/me', loggedIn, async (req, res) => {
    const matchId = String(req.params.id);
    if (!(await matchExists(matchId))) return void notFound(res);
    const round = req.query.match === 'current' ? await roundNow(pool, matchId) : null;
    res.json({ row: await leaderboardRow(pool, matchId, res.locals.user.id, round) });
  });

  app.post('/api/matches/:id/chat', loggedIn, async (req, res) => {
    if (busy() >= 1) return paused(res, 'Chat');
    const { text } = Chat.parse(req.body);
    const matchId = String(req.params.id);
    if (!(await matchExists(matchId))) return void notFound(res);
    const result = await postMessage(pool, matchId, res.locals.user, text, moderate);
    if (typeof result !== 'string') return void res.status(201).json({ message: result });
    const { status, error, retryAfter } = REFUSED[result];
    if (retryAfter) res.set('Retry-After', String(retryAfter));
    res.status(status).json({ error });
  });

  app.post('/api/matches/:id/chat/:messageId/report', loggedIn, async (req, res) => {
    const messageId = MessageId.parse(req.params.messageId);
    const result = await reportMessage(pool, String(req.params.id), messageId, res.locals.user.id);
    if (result === 'no-message') return void res.status(404).json({ error: 'No such message' });
    if (result === 'own') return void res.status(400).json({ error: 'You cannot report your own message' });
    sharedChat.forget(String(req.params.id)); // the message may have just been taken down
    res.status(204).end();
  });

  app.get('/api/matches/:id/chat', async (req, res) => {
    const body = await sharedChat(req.params.id);
    if (!body) return void notFound(res);
    sendPacked(req, res, body);
  });

  // Open to everyone, like the score. The AI has a daily budget, and keywords take over after that.
  app.post('/api/matches/:id/ask', async (req, res) => {
    const { question, upto, before } = Question.parse(req.body);
    if (screen(question) === 'self-harm') return void res.json({ answer: HELPLINE });
    if (busy() >= 3) return paused(res, 'Ask');
    const reply = await ask(req.params.id, question, upto, addressOf(req), before);
    if (!reply) return void notFound(res);
    res.json(reply);
  });

  // Wicket alerts need no account, like the score.
  app.get('/api/push/key', async (_req, res) => { res.json({ publicKey: (await pushKeys(pool)).publicKey }); });
  app.post('/api/push/subscribe', async (req, res) => {
    await subscribe(pool, Subscription.parse(req.body));
    res.status(201).json({ ok: true });
  });
  app.delete('/api/push/subscribe', async (req, res) => {
    await unsubscribe(pool, Unsubscribe.parse(req.body).endpoint);
    res.status(204).end();
  });

  // Brings the next ball early. The seed has already decided it, so not even an admin can choose the result.
  app.post('/api/matches/:id/simulate', requireAuth(pool, jwtSecret, 'admin'), async (req, res) => {
    const ball = await bowlBall(String(req.params.id));
    if (!ball) return void notFound(res);
    res.status(201).json({ ball });
  });

  app.use('/api', (_req, res) => { res.status(404).json({ error: 'No such endpoint' }); });

  // The web client, built by Vite. File names in /assets change with their content, so cache them for good.
  app.use('/assets', express.static(`${WEB_DIR}/assets`, { immutable: true, maxAge: '1y' }));
  app.use(express.static(WEB_DIR));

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
