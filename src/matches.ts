import type pg from 'pg';
import { inTransaction } from './db.js';
import { applyBall, buildScorecard, newMatch, scoreOf, type BallEvent, type MatchState } from './scoring.js';
import { nextDelivery, type Outcome, type Rng } from './simulator.js';
import { TEAMS } from './teams.js';

export const DEMO_MATCH = 'demo';

/** The Postgres channel that tells every server about a new ball. */
export const BALL_CHANNEL = 'balls';

/** A ball as stored and sent. `at` is the server time in milliseconds, used to measure delay. */
export type LiveBall = BallEvent & { at: number };

export async function seedDemoMatch(pool: pg.Pool, oversPerInnings: number) {
  const title = `${TEAMS[0].name} vs ${TEAMS[1].name}`;
  // DO NOTHING keeps the running match when the server restarts.
  await pool.query('INSERT INTO matches (id, title, state) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
    [DEMO_MATCH, title, newMatch(TEAMS, oversPerInnings)]);
}

/**
 * Bowl one ball. The ball and the new match state are saved together, so the feed has no gaps.
 * FOR UPDATE makes a second caller (an admin, or another server) wait its turn for the next seq.
 */
export async function bowl(
  pool: pg.Pool, matchId: string, keepRounds: number, forced?: Outcome, rng: Rng = Math.random,
): Promise<LiveBall | null> {
  return inTransaction(pool, async (tx) => {
    const { rows } = await tx.query<{ state: MatchState }>('SELECT state FROM matches WHERE id = $1 FOR UPDATE', [matchId]);
    if (!rows[0]) return null;
    const { event, next } = applyBall(rows[0].state, matchId, nextDelivery(rows[0].state, rng, forced));
    const ball: LiveBall = { ...event, at: Date.now() };
    await tx.query('INSERT INTO balls (match_id, seq, round, innings, event) VALUES ($1, $2, $3, $4, $5)',
      [matchId, event.seq, event.round, event.innings, ball]);
    await tx.query('UPDATE matches SET state = $2 WHERE id = $1', [matchId, next]);
    // Postgres sends this only if the transaction commits, so fans never see a ball that was not saved.
    await tx.query('SELECT pg_notify($1, $2)', [BALL_CHANNEL, JSON.stringify(ball)]);
    if (event.matchComplete) {
      // The demo never stops, so drop old matches to keep a replay small.
      await tx.query('DELETE FROM balls WHERE match_id = $1 AND round <= $2', [matchId, next.round - keepRounds]);
    }
    return ball;
  });
}

export async function ballsSince(pool: pg.Pool, matchId: string, since: number): Promise<LiveBall[]> {
  const { rows } = await pool.query<{ event: LiveBall }>(
    'SELECT event FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq', [matchId, since]);
  return rows.map((r) => r.event);
}

const summary = (id: string, title: string, s: MatchState) => ({
  id,
  title,
  status: 'live',
  round: s.round,
  innings: s.innings,
  battingTeam: s.teams[s.innings - 1]!.name,
  score: scoreOf(s),
  lastSeq: s.lastSeq,
});

export async function listMatches(pool: pg.Pool) {
  const { rows } = await pool.query<{ id: string; title: string; state: MatchState }>(
    'SELECT id, title, state FROM matches ORDER BY id');
  return rows.map((r) => summary(r.id, r.title, r.state));
}

/** One match with the full scorecard of every innings played so far. */
export async function getMatch(pool: pg.Pool, matchId: string) {
  // One statement, so the score and the balls are from the same moment.
  const { rows } = await pool.query<{ title: string; state: MatchState; balls: BallEvent[] | null }>(
    `SELECT m.title, m.state,
            (SELECT jsonb_agg(b.event ORDER BY b.seq) FROM balls b
              WHERE b.match_id = m.id AND b.round = (m.state->>'round')::int) AS balls
       FROM matches m WHERE m.id = $1`, [matchId]);
  if (!rows[0]) return null;
  const { title, state } = rows[0];
  const balls = rows[0].balls ?? [];
  const innings = [];
  for (let i = 1; i <= state.innings; i++) {
    const own = balls.filter((b) => b.innings === i);
    innings.push({
      innings: i,
      battingTeam: state.teams[i - 1]!.name,
      score: own.at(-1)?.score ?? scoreOf(state),
      ...buildScorecard(own),
    });
  }
  return { ...summary(matchId, title, state), scorecard: innings };
}
