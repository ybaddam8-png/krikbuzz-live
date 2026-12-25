import { setTimeout as sleep } from 'node:timers/promises';
import type pg from 'pg';
import { commentaryFor, summariseInnings, type InningsSummary } from './commentary.js';
import { inTransaction, notify } from './db.js';
import { nextBall } from './play.js';
import { nextOver, scorePredictions } from './predictions.js';
import { buildScorecard, newMatch, scoreOf, type BallEvent, type MatchState } from './scoring.js';
import type { Outcome } from './simulator.js';
import { situations } from './situation.js';
import { TEAMS } from './teams.js';

export const DEMO_MATCH = 'demo';

/**
 * A ball as stored and sent. `at` is the server time in milliseconds, used to measure delay. `situation` is what
 * the ball did to the match, such as "The Hawks need 85 from 38 balls.", for the balls that have it.
 */
export type LiveBall = BallEvent & { at: number; commentary: string; commentarySource: 'ai' | 'template'; situation: string | null };

export async function seedDemoMatch(pool: pg.Pool, oversPerInnings: number) {
  const title = `${TEAMS[0].name} vs ${TEAMS[1].name}`;
  // DO NOTHING keeps the running match when the server restarts.
  await pool.query('INSERT INTO matches (id, title, state) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
    [DEMO_MATCH, title, newMatch(TEAMS, oversPerInnings)]);
}

/**
 * Bowl one ball. The ball and the new match state are saved together, so the feed has no gaps.
 * FOR UPDATE makes a second caller (an admin, or another server) wait its turn for the next seq.
 * A ball started before `dueAt` is committed, and so sent to fans, only when that time comes.
 */
export async function bowl(
  pool: pg.Pool, matchId: string, keepRounds: number, forced?: Outcome, dueAt = 0,
): Promise<LiveBall | null> {
  return inTransaction(pool, async (tx) => {
    const { rows } = await tx.query<{ state: MatchState; seed: string }>(
      'SELECT state, seed FROM matches WHERE id = $1 FOR UPDATE', [matchId]);
    if (!rows[0]) return null;
    const { state, seed } = rows[0];
    const { event, next } = nextBall(state, matchId, seed, forced);
    // This innings for the match situation, and at least the last 60 balls so that a line does not come back too soon.
    const { rows: before } = await tx.query<{ event: LiveBall }>(
      'SELECT event FROM balls WHERE match_id = $1 AND (seq >= $2 - 60 OR (round = $3 AND innings = $4)) ORDER BY seq',
      [matchId, event.seq, event.round, event.innings]);
    const innings = before.map((r) => r.event).filter((b) => b.round === event.round && b.innings === event.innings);
    const ball: LiveBall = {
      ...event,
      ...(await commentaryFor(tx, event, before.map((r) => r.event.commentary))),
      situation: situations([...innings, event], state.oversPerInnings).get(event.seq) ?? null,
      at: Math.max(Date.now(), dueAt),
    };
    await tx.query('INSERT INTO balls (match_id, seq, round, innings, event) VALUES ($1, $2, $3, $4, $5)',
      [matchId, event.seq, event.round, event.innings, ball]);
    await tx.query('UPDATE matches SET state = $2 WHERE id = $1', [matchId, next]);
    await notify(tx, ball);
    await scorePredictions(tx, ball);
    if (event.inningsComplete) await notify(tx, await summariseInnings(tx, event));
    if (event.matchComplete) {
      // The demo never stops, so drop old matches to keep a replay small.
      await tx.query('DELETE FROM balls WHERE match_id = $1 AND round <= $2', [matchId, next.round - keepRounds]);
      await tx.query('DELETE FROM innings_summaries WHERE match_id = $1 AND round <= $2', [matchId, next.round - keepRounds]);
    }
    // Everything is saved but not committed. A timer can fire a millisecond early, hence the loop.
    while (Date.now() < ball.at) await sleep(ball.at - Date.now());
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
  const { rows } = await pool.query<{ title: string; state: MatchState; balls: BallEvent[] | null; summary: InningsSummary | null; lastResult: string | null }>(
    `SELECT m.title, m.state,
            (SELECT jsonb_agg(b.event ORDER BY b.seq) FROM balls b
              WHERE b.match_id = m.id AND b.round = (m.state->>'round')::int) AS balls,
            (SELECT i.summary FROM innings_summaries i
              WHERE i.match_id = m.id ORDER BY i.round DESC, i.innings DESC LIMIT 1) AS summary,
            (SELECT b.event->>'result' FROM balls b WHERE b.match_id = m.id AND b.round = (m.state->>'round')::int - 1
                AND b.event->>'result' IS NOT NULL LIMIT 1) AS "lastResult"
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
  return {
    ...summary(matchId, title, state),
    oversPerInnings: state.oversPerInnings,
    firstSeq: balls[0]?.seq ?? state.lastSeq + 1, // a fan replays from here to see the whole match
    predictionWindow: nextOver(state),
    scorecard: innings,
    latestSummary: rows[0].summary,
    lastResult: rows[0].lastResult,
  };
}
