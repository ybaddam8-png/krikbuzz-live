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
`;

export const createPool = (connectionString: string) => {
  const pool = new pg.Pool({ connectionString, max: 10, connectionTimeoutMillis: 5000 });
  // Without this listener, a dropped idle connection would crash the whole process.
  pool.on('error', (err) => console.error('idle database connection failed:', err.message));
  return pool;
};

/** The Postgres channel that tells every server what just happened. */
export const EVENT_CHANNEL = 'events';

/** Postgres sends this only if the transaction commits, so fans never see something that was not saved. */
export const notify = (tx: pg.PoolClient, event: { type: string; matchId: string }) =>
  tx.query('SELECT pg_notify($1, $2)', [EVENT_CHANNEL, JSON.stringify(event)]);

export const migrate = (pool: pg.Pool) => pool.query(SCHEMA);

/** Run fn in one transaction: everything it writes is saved, or nothing is. */
export async function inTransaction<T>(pool: pg.Pool, fn: (tx: pg.PoolClient) => Promise<T>): Promise<T> {
  const tx = await pool.connect();
  let broken: Error | undefined;
  try {
    await tx.query('BEGIN');
    const result = await fn(tx);
    await tx.query('COMMIT');
    return result;
  } catch (err) {
    await tx.query('ROLLBACK').catch((e: Error) => { broken = e; });
    throw err;
  } finally {
    tx.release(broken); // a connection that could not roll back is thrown away
  }
}
