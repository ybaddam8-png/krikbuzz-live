import { createServer } from 'node:http';
import { createApp } from './app.js';
import { createAsker } from './ask.js';
import { seedUser } from './auth.js';
import { watchLoad } from './busy.js';
import { createModerator } from './chat.js';
import { createPlanner } from './commentary.js';
import { loadConfig } from './config.js';
import { createPool, migrate } from './db.js';
import { createHub } from './hub.js';
import { createGemini } from './llm.js';
import { bowl, DEMO_MATCH, seedDemoMatch } from './matches.js';
import { sendWicketAlert } from './push.js';
import { publishToRedis } from './redis.js';
import { startTicker } from './ticker.js';

const config = loadConfig();
const pool = createPool(config.DATABASE_URL);

await migrate(pool);
await seedDemoMatch(pool, config.OVERS_PER_INNINGS);
await seedUser(pool, config.ADMIN_EMAIL, config.ADMIN_PASSWORD, 'Match Admin', 'admin');
await seedUser(pool, config.FAN_EMAIL, config.FAN_PASSWORD, 'Test Fan', 'fan');
if (config.DEMO_ADMIN_PASSWORD) await seedUser(pool, config.DEMO_ADMIN_EMAIL, config.DEMO_ADMIN_PASSWORD, 'Demo Admin', 'admin');

const llm = config.GEMINI_API_KEY ? createGemini(config.GEMINI_API_KEY, fetch, { groq: config.GROQ_API_KEY, openrouter: config.OPENROUTER_API_KEY }) : null;
if (!llm) console.warn('GEMINI_API_KEY is not set. AI features use their fallbacks.');

const server = createServer();
const stopPublishing = config.REDIS_URL ? await publishToRedis(config.REDIS_URL) : undefined;
const hub = await createHub(pool, server, config.DATABASE_URL, config.REDIS_URL);

// Saving a ball also announces it through Postgres or Redis, and the hub sends it on to the fans.
const bowlBall = async (matchId: string, dueAt?: number) => {
  const ball = await bowl(pool, matchId, config.KEEP_ROUNDS, undefined, dueAt);
  // Only the server that bowled sends alerts, so nobody gets two. Not awaited: a ball never waits.
  if (ball?.wicket) sendWicketAlert(pool, ball).catch((err: Error) => console.error('wicket alerts failed:', err.message));
  return ball;
};

server.on('request', createApp({
  pool, jwtSecret: config.JWT_SECRET, bowlBall, moderate: createModerator(llm), ask: createAsker(pool, llm),
  freshMs: 500, busy: watchLoad(), recentBalls: hub.recent,
}));
server.listen(config.PORT, () => console.log(`Krikbuzz Live is on port ${config.PORT}`));
const planCommentary = llm && createPlanner(pool, llm, DEMO_MATCH);
const stopTicker = startTicker(config.DATABASE_URL, config.BALL_INTERVAL_MS, async (dueAt) => {
  await bowlBall(DEMO_MATCH, dueAt);
  void planCommentary?.(); // not awaited, so a slow AI can never hold up the next ball
});

// The host sends SIGTERM before a restart. Finish open requests, then leave.
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    setTimeout(() => process.exit(1), 10_000).unref();
    void (async () => {
      await stopTicker();
      hub.close();
      await new Promise((resolve) => server.close(resolve));
      stopPublishing?.();
      await pool.end();
      process.exit(0);
    })();
  });
}
