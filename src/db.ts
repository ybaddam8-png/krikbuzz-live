import pg from 'pg';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS matches (
  id    TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  state JSONB NOT NULL
);
-- Decides every delivery of the match. Never send it to a fan: it gives away the future.
ALTER TABLE matches ADD COLUMN IF NOT EXISTS seed TEXT NOT NULL DEFAULT gen_random_uuid()::text;

-- event is exactly the message fans receive, so a replayed ball is identical to the live one.
CREATE TABLE IF NOT EXISTS balls (
  match_id   TEXT NOT NULL REFERENCES matches(id),
  seq        BIGINT NOT NULL,
  round      INT NOT NULL,
  innings    INT NOT NULL,
  event      JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, seq)
);
CREATE INDEX IF NOT EXISTS balls_by_innings ON balls (match_id, round, innings, seq);

CREATE TABLE IF NOT EXISTS predictions (
  id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  match_id   TEXT NOT NULL REFERENCES matches(id),
  user_id    BIGINT NOT NULL REFERENCES users(id),
  round      INT NOT NULL,
  innings    INT NOT NULL,
  over_no    INT NOT NULL,
  bucket     TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  points     INT, -- empty until the over ends
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (match_id, round, innings, over_no, user_id) -- one prediction per fan per over
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  match_id   TEXT NOT NULL REFERENCES matches(id),
  user_id    BIGINT NOT NULL REFERENCES users(id),
  text       TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'visible', 'blocked')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS chat_by_user ON chat_messages (user_id, created_at);
CREATE INDEX IF NOT EXISTS chat_by_match ON chat_messages (match_id, id) WHERE status = 'visible';

CREATE TABLE IF NOT EXISTS chat_reports (
  message_id BIGINT NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
  user_id    BIGINT NOT NULL REFERENCES users(id),
  PRIMARY KEY (message_id, user_id) -- one report per fan per message
);

-- Browsers that asked for wicket alerts, and values the server makes once and keeps.
CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint   TEXT PRIMARY KEY,
  keys       JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY, value JSONB NOT NULL);

-- AI lines written before their ball is bowled. A line is used only if facts match the real ball.
CREATE TABLE IF NOT EXISTS commentary (
  match_id TEXT NOT NULL REFERENCES matches(id),
  seq      BIGINT NOT NULL,
  kind     TEXT NOT NULL CHECK (kind IN ('ball', 'summary')),
  facts    TEXT NOT NULL,
  line     TEXT, -- empty if the AI line was rejected
  PRIMARY KEY (match_id, seq, kind)
);

CREATE TABLE IF NOT EXISTS innings_summaries (
  match_id TEXT NOT NULL REFERENCES matches(id),
  round    INT NOT NULL,
  innings  INT NOT NULL,
  summary  JSONB NOT NULL,
  PRIMARY KEY (match_id, round, innings)
);
`;

const QUERY_LIMIT_MS = 8000;

/**
 * A connection can die without a word, and a query on it would then wait for ever. So every query has a
 * time limit, and Postgres frees the rows of a transaction whose server has gone quiet.
 */
export const createPool = (connectionString: string, queryLimitMs = QUERY_LIMIT_MS) => {
  const pool = new pg.Pool({
    connectionString, max: 10, connectionTimeoutMillis: 5000,
    query_timeout: queryLimitMs, idle_in_transaction_session_timeout: queryLimitMs,
  });
  // Postgres can close any connection, for example when it restarts. An error event that nobody listens to
  // would then stop the whole server. The pool hears the idle connections only, so each gets its own listener.
  pool.on('error', (err) => console.error('idle database connection failed:', err.message));
  pool.on('connect', (client) => client.on('error', () => {})); // the transaction on it fails, and says so
  return pool;
};

/** The Postgres channel that tells every server what just happened. */
export const EVENT_CHANNEL = 'events';

// Set when Redis carries the events instead of Postgres. See redis.ts.
let publish: ((text: string) => void) | null = null;
export const publishThrough = (send: typeof publish) => { publish = send; };
const unsent = new WeakMap<pg.PoolClient, string[]>(); // what each open transaction has to say

/**
 * Tell every server about something. It goes out only if the transaction commits, so fans never see
 * something that was not saved. Postgres sees to that itself; for Redis, inTransaction waits.
 */
export async function notify(tx: pg.PoolClient, event: object & { type: string; matchId: string }) {
  const text = JSON.stringify(event);
  if (publish) unsent.get(tx)!.push(text);
  else await tx.query('SELECT pg_notify($1, $2)', [EVENT_CHANNEL, text]);
}

export const migrate = (pool: pg.Pool) => pool.query(SCHEMA);

/** Run fn in one transaction: everything it writes is saved, or nothing is. */
export async function inTransaction<T>(pool: pg.Pool, fn: (tx: pg.PoolClient) => Promise<T>): Promise<T> {
  const tx = await pool.connect();
  let broken: Error | undefined;
  try {
    await tx.query('BEGIN');
    unsent.set(tx, []);
    const result = await fn(tx);
    await tx.query('COMMIT');
    for (const text of unsent.get(tx)!) publish?.(text);
    return result;
  } catch (err) {
    await tx.query('ROLLBACK').catch((e: Error) => { broken = e; });
    throw err;
  } finally {
    tx.release(broken); // a connection that could not roll back is thrown away
  }
}
