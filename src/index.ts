import { createServer } from 'node:http';
import { createApp } from './app.js';
import { seedUser } from './auth.js';
import { loadConfig } from './config.js';
import { createPool, migrate } from './db.js';
import { createHub } from './hub.js';
import { bowl, DEMO_MATCH, seedDemoMatch } from './matches.js';
import type { Outcome } from './simulator.js';
import { startTicker } from './ticker.js';

const config = loadConfig();
const pool = createPool(config.DATABASE_URL);

await migrate(pool);
await seedDemoMatch(pool, config.OVERS_PER_INNINGS);
await seedUser(pool, config.ADMIN_EMAIL, config.ADMIN_PASSWORD, 'Match Admin', 'admin');
await seedUser(pool, config.FAN_EMAIL, config.FAN_PASSWORD, 'Test Fan', 'fan');

const server = createServer();
const hub = await createHub(pool, server);

// Save first, then send. Anything a fan has seen can always be replayed.
async function bowlBall(matchId: string, outcome?: Outcome) {
  const ball = await bowl(pool, matchId, config.KEEP_ROUNDS, outcome);
  if (ball) void hub.publish(ball);
  return ball;
}

server.on('request', createApp({ pool, jwtSecret: config.JWT_SECRET, bowlBall }));
server.listen(config.PORT, () => console.log(`Krikbuzz Live is on port ${config.PORT}`));
const stopTicker = startTicker(config.DATABASE_URL, config.BALL_INTERVAL_MS, () => bowlBall(DEMO_MATCH));

// The host sends SIGTERM before a restart. Finish open requests, then leave.
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    setTimeout(() => process.exit(1), 10_000).unref();
    void (async () => {
      await stopTicker();
      hub.close();
      await new Promise((resolve) => server.close(resolve));
      await pool.end();
      process.exit(0);
    })();
  });
}
