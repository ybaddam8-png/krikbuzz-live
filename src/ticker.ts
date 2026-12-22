import pg from 'pg';

const LEADER_LOCK = 7_265_001; // any fixed number, as long as every server uses the same one

/**
 * Calls bowlOne on a steady beat, on one server at a time.
 * The leader holds a Postgres advisory lock. If it dies, its connection closes, Postgres frees the
 * lock and another server takes over within one beat.
 */
export function startTicker(connectionString: string, intervalMs: number, bowlOne: () => Promise<unknown>) {
  let lock: pg.Client | null = null;
  let stopped = false;
  let timer: NodeJS.Timeout;
  let due = Date.now() + intervalMs;

  async function isLeader(): Promise<boolean> {
    if (lock) return true;
    const client = new pg.Client({ connectionString, connectionTimeoutMillis: 5000, keepAlive: true });
    const lost = () => { if (lock === client) lock = null; };
    client.on('error', lost);
    client.on('end', lost);
    try {
      await client.connect();
      const { rows } = await client.query('SELECT pg_try_advisory_lock($1) AS ok', [LEADER_LOCK]);
      if (rows[0].ok && !stopped) {
        lock = client;
        return true;
      }
    } catch (err) {
      await client.end().catch(() => {});
      throw err;
    }
    await client.end();
    return false;
  }

  async function beat() {
    try {
      if (await isLeader()) await bowlOne();
    } catch (err) {
      console.error('ball skipped, will retry:', (err as Error).message);
    }
    if (stopped) return;
    // Aim at a fixed beat, so time spent saving a ball does not slow the match down.
    // After a long stall, start again from now and do not rush out a burst of balls.
    due = Math.max(due + intervalMs, Date.now());
    timer = setTimeout(beat, due - Date.now());
  }

  timer = setTimeout(beat, intervalMs);

  return async function stop() {
    stopped = true;
    clearTimeout(timer);
    await lock?.end().catch(() => {});
  };
}
