import { createApp } from './app.js';
import { seedUser } from './auth.js';
import { loadConfig } from './config.js';
import { createPool, migrate } from './db.js';
import { bowl, DEMO_MATCH, seedDemoMatch } from './matches.js';
import { startTicker } from './ticker.js';

const config = loadConfig();
const pool = createPool(config.DATABASE_URL);

await migrate(pool);
await seedDemoMatch(pool, config.OVERS_PER_INNINGS);
await seedUser(pool, config.ADMIN_EMAIL, config.ADMIN_PASSWORD, 'Match Admin', 'admin');
await seedUser(pool, config.FAN_EMAIL, config.FAN_PASSWORD, 'Test Fan', 'fan');

const app = createApp({ pool, jwtSecret: config.JWT_SECRET, keepRounds: config.KEEP_ROUNDS });
const server = app.listen(config.PORT, () => console.log(`Krikbuzz Live is on port ${config.PORT}`));
const stopTicker = startTicker(config.DATABASE_URL, config.BALL_INTERVAL_MS, () =>
  bowl(pool, DEMO_MATCH, config.KEEP_ROUNDS));

// The host sends SIGTERM before a restart. Finish open requests, then leave.
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    setTimeout(() => process.exit(1), 10_000).unref();
    void (async () => {
      await stopTicker();
      await new Promise((resolve) => server.close(resolve));
      await pool.end();
      process.exit(0);
    })();
  });
}
