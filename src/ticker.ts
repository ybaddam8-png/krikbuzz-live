import { setTimeout as sleep } from 'node:timers/promises';
import pg from 'pg';

const LEADER_LOCK = 7_265_001; // any fixed number, as long as every server uses the same one
/** A ball is started this long before it is due, so that a slow save does not make it late. */
const HEAD_START_MS = 500;

/**
 * Calls bowlOne on a steady beat, on one server at a time. Each call comes a little early and is
 * told when its ball is due.
 * The leader holds a Postgres advisory lock. If it dies, its connection closes, Postgres frees the
 * lock and another server takes over within one beat. A leader that is still connected but has stopped
 * bowling is cut off by the next server that notices.
 */
export function startTicker(connectionString: string, intervalMs: number, bowlOne: (dueAt: number) => Promise<unknown>) {
  const headStart = Math.min(HEAD_START_MS, intervalMs / 2);
  let lock: pg.Client | null = null;
  let stopped = false;
  let timer: NodeJS.Timeout;
  let due = Date.now() + intervalMs;
  const tooLong = intervalMs * 4; // with no ball for this long, something is stuck
  let refusedSince: number | null = null; // when another server was first found holding the lock

  async function isLeader(): Promise<boolean> {
    if (lock) return true;
    const client = new pg.Client({ connectionString, connectionTimeoutMillis: 5000, query_timeout: 5000, keepAlive: true });
    const lost = () => { if (lock === client) lock = null; };
    client.on('error', lost);
    client.on('end', lost);
    try {
      await client.connect();
      const { rows } = await client.query('SELECT pg_try_advisory_lock($1) AS ok', [LEADER_LOCK]);
      if (rows[0].ok && !stopped) {
        lock = client;
        refusedSince = null;
        return true;
      }
      refusedSince ??= performance.now();
      if (!stopped && performance.now() - refusedSince > tooLong) await cutOffStuckLeader(client);
      return false;
    } finally {
      // Not awaited, because saying goodbye on a dead connection can take for ever.
      if (lock !== client) client.end().catch(() => {});
    }
  }

  /** Close the connection that holds the lock, if no ball has been bowled for too long. The next beat takes over. */
  async function cutOffStuckLeader(client: pg.Client) {
    const { rowCount } = await client.query(
      `SELECT pg_terminate_backend(pid) FROM pg_locks
        WHERE locktype = 'advisory' AND classid = 0 AND objid = $1 AND granted
          AND database = (SELECT oid FROM pg_database WHERE datname = current_database())
          AND NOT EXISTS (SELECT 1 FROM balls WHERE created_at > now() - $2 * interval '1 millisecond')`,
      [LEADER_LOCK, tooLong]);
    if (rowCount) console.error('the server holding the lock has stopped bowling, taking over');
  }

  /** Bowl, but stop waiting for a ball that takes too long, so that the next beat always comes. */
  async function bowlInTime() {
    const done = new AbortController();
    const limit = sleep(tooLong, undefined, { signal: done.signal }).then(() => { throw new Error('it took too long'); });
    try {
      await Promise.race([bowlOne(due), limit]);
    } finally {
      done.abort();
      limit.catch(() => {});
    }
  }

  async function beat() {
    try {
      if (await isLeader()) await bowlInTime();
    } catch (err) {
      console.error('ball skipped, will retry:', (err as Error).message);
    }
    if (stopped) return;
    // Aim at a fixed beat, so time spent saving a ball does not slow the match down.
    // After a long stall, start again from now and do not rush out a burst of balls.
    // If the clock was set back, `due` is far away, so never wait longer than one beat.
    const now = Date.now();
    due = Math.min(Math.max(due + intervalMs, now + headStart), now + intervalMs + headStart);
    timer = setTimeout(beat, due - headStart - Date.now());
  }

  timer = setTimeout(beat, intervalMs - headStart);

  return async function stop() {
    stopped = true;
    clearTimeout(timer);
    await lock?.end().catch(() => {});
  };
}
