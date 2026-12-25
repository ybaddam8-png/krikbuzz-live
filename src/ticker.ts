import { setTimeout as sleep } from 'node:timers/promises';
import pg from 'pg';

const LEADER_LOCK = 7_265_001; // any fixed number, as long as every server uses the same one
/** The Postgres channel on which a server that has just started asks for the lock. */
const HANDOVER = 'ticker_handover';
/** When the newest ball was bowled and when it was saved. It reads one row for each match, however long the history is. */
const LAST_BALL = `(SELECT (event->>'at')::float8 AS at, created_at FROM matches m,
  LATERAL (SELECT event, created_at FROM balls WHERE match_id = m.id ORDER BY seq DESC LIMIT 1) b) AS last_ball`;
/** A ball is started this long before it is due, so that a slow save does not make it late. */
const HEAD_START_MS = 500;

/**
 * Calls bowlOne on a steady beat, on one server at a time. Each call comes a little early and is
 * told when its ball is due.
 * The leader holds a Postgres advisory lock. A server that has just started asks for it once, and the
 * leader gives it up straight after its next ball. So a deploy moves the match to the new server while
 * the old one is still healthy. If a leader dies, Postgres frees the lock and another server takes over
 * at once. A leader that holds the lock but has stopped bowling is cut off.
 */
export function startTicker(connectionString: string, intervalMs: number, bowlOne: (dueAt: number) => Promise<unknown>) {
  const headStart = Math.min(HEAD_START_MS, intervalMs / 2);
  const retryMs = Math.min(250, intervalMs / 4); // how often a waiting server tries the lock
  const ballLimit = intervalMs * 4; // stop waiting for a ball that takes this long
  const stuckAfter = intervalMs * 2; // with no ball for this long, whoever holds the lock is stuck
  let session: pg.Client | null = null; // the connection that holds the lock, or waits for it
  let isLeader = false;
  let hasAsked = false; // a server asks for the lock once, so that two never take it from each other in turn
  let isAsked = false; // a newer server wants the lock
  let standAsideUntil = 0;
  let refusedSince: number | null = null; // when another server was first found holding the lock
  let stopped = false;
  let timer: NodeJS.Timeout;
  let running: Promise<void> = Promise.resolve();
  let due = Date.now() + intervalMs;

  async function connect(): Promise<pg.Client> {
    const client = new pg.Client({ connectionString, connectionTimeoutMillis: 5000, query_timeout: 5000, keepAlive: true });
    client.on('error', () => drop(client));
    client.on('end', () => drop(client));
    client.on('notification', () => { if (isLeader) isAsked = true; });
    await client.connect();
    await client.query(`LISTEN ${HANDOVER}`);
    return client;
  }

  /** Forget a connection. Not awaited, because saying goodbye on a dead one can take for ever. */
  function drop(client: pg.Client | null) {
    if (session === client) { session = null; isLeader = false; }
    client?.end().catch(() => {});
  }

  /** Try to become the leader. On success, `due` follows on from the last ball, whoever bowled it. */
  async function takeLead(): Promise<boolean> {
    if (performance.now() < standAsideUntil) return false;
    try {
      const client = (session ??= await connect());
      const { rows } = await client.query('SELECT pg_try_advisory_lock($1) AS ok', [LEADER_LOCK]);
      if (!rows[0].ok) {
        refusedSince ??= performance.now();
        if (!hasAsked) await client.query('SELECT pg_notify($1, $2)', [HANDOVER, '']);
        hasAsked = true;
        if (performance.now() - refusedSince > stuckAfter) await cutOffStuckLeader(client);
        return false;
      }
      refusedSince = null;
      hasAsked = true;
      isLeader = true;
      const { rows: [last] } = await client.query<{ at: number | null }>(`SELECT max(at) AS at FROM ${LAST_BALL}`);
      const now = Date.now();
      due = Math.min(Math.max((last?.at ?? 0) + intervalMs, now + headStart), now + intervalMs);
      return true;
    } catch (err) {
      drop(session);
      throw err;
    }
  }

  /**
   * If no ball has been bowled for too long, close the connection that holds the lock, and any that went
   * silent halfway through saving a ball and so still holds the match row. The next try takes over.
   */
  async function cutOffStuckLeader(client: pg.Client) {
    const { rowCount } = await client.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
        WHERE datname = current_database() AND pid <> pg_backend_pid()
          AND (pid IN (SELECT pid FROM pg_locks WHERE locktype = 'advisory' AND classid = 0 AND objid = $1 AND granted)
            OR (state = 'idle in transaction' AND state_change < now() - $2 / 2 * interval '1 millisecond'))
          AND NOT EXISTS (SELECT 1 FROM ${LAST_BALL} WHERE created_at > now() - $2 * interval '1 millisecond')`,
      [LEADER_LOCK, stuckAfter]);
    if (rowCount) console.error('the server holding the lock has stopped bowling, taking over');
  }

  /** Give the lock to the newer server that asked for it, and stay out of its way for two beats. */
  async function stepDown() {
    isAsked = false;
    isLeader = false;
    standAsideUntil = performance.now() + 2 * intervalMs;
    await session?.query('SELECT pg_advisory_unlock($1)', [LEADER_LOCK]).catch(() => drop(session));
  }

  /** Bowl, but stop waiting for a ball that takes too long, so that the next beat always comes. */
  async function bowlInTime() {
    const done = new AbortController();
    const limit = sleep(ballLimit, undefined, { signal: done.signal }).then(() => { throw new Error('it took too long'); });
    try {
      await Promise.race([bowlOne(due), limit]);
    } finally {
      done.abort();
      limit.catch(() => {});
    }
  }

  const beatIn = (ms: number) => { if (!stopped) timer = setTimeout(() => { running = beat(); }, ms); };

  async function beat() {
    try {
      if (!isLeader) {
        if (!(await takeLead())) return beatIn(retryMs);
        const wait = due - headStart - Date.now();
        if (wait > 0) return beatIn(wait); // the last ball was a moment ago, on another server
      }
      if (stopped) return;
      await bowlInTime();
    } catch (err) {
      console.error('ball skipped, will retry:', (err as Error).message);
    }
    if (isAsked) {
      await stepDown();
      return beatIn(retryMs);
    }
    // Aim at a fixed beat, so time spent saving a ball does not slow the match down.
    // After a long stall, start again from now and do not rush out a burst of balls.
    // If the clock was set back, `due` is far away, so never aim more than two beats ahead.
    const now = Date.now();
    due = Math.min(Math.max(due + intervalMs, now + headStart), now + 2 * intervalMs);
    beatIn(due - headStart - now);
  }

  beatIn(0);

  return async function stop() {
    stopped = true;
    clearTimeout(timer);
    // Let a ball that is on its way land first, so the next server does not bowl on top of it.
    await Promise.race([running, sleep(intervalMs, undefined, { ref: false })]);
    await session?.end().catch(() => {});
  };
}
