import type pg from 'pg';
import { inTransaction, notify } from './db.js';
import type { BallEvent, MatchState } from './scoring.js';

export const BUCKETS = ['0-5', '6-10', '11+'] as const;
export type Bucket = (typeof BUCKETS)[number];

export const bucketOf = (runs: number): Bucket => (runs <= 5 ? '0-5' : runs <= 10 ? '6-10' : '11+');

/** 10 points for the right bucket, 3 for the one next to it on either side, otherwise 0. */
export function pointsFor(guess: Bucket, runs: number): number {
  const distance = Math.abs(BUCKETS.indexOf(guess) - BUCKETS.indexOf(bucketOf(runs)));
  return distance === 0 ? 10 : distance === 1 ? 3 : 0;
}

/** An over starts with its first delivery, even if that is a wide. */
export function hasStarted(s: MatchState, innings: number, over: number): boolean {
  if (innings !== s.innings) return innings < s.innings;
  const current = Math.floor(s.legalBalls / 6);
  return over < current || (over === current && s.ballsInOver > 0);
}

/** The next over fans can predict. During the last over of a match it is the next match's first. */
export function nextOver(s: MatchState): { round?: number; innings: number; over: number } {
  const over = Math.floor(s.legalBalls / 6) + (s.ballsInOver > 0 ? 1 : 0);
  if (over < s.oversPerInnings) return { innings: s.innings, over };
  return s.innings === 1 ? { innings: 2, over: 0 } : { round: s.round + 1, innings: 1, over: 0 };
}

export interface Prediction { round: number; innings: number; over: number; bucket: Bucket; points: number | null }
const FIELDS = 'round, innings, over_no AS over, bucket, points';

export async function predict(
  pool: pg.Pool, matchId: string, userId: string, guess: { innings: number; over: number; bucket: Bucket },
): Promise<Prediction | 'no-match' | 'no-over' | 'locked' | 'duplicate'> {
  return inTransaction(pool, async (tx) => {
    // bowl() takes this same row with FOR UPDATE, so the over cannot start between the check and the insert.
    const { rows: [match] } = await tx.query<{ state: MatchState }>(
      'SELECT state FROM matches WHERE id = $1 FOR SHARE', [matchId]);
    if (!match) return 'no-match';
    if (guess.over >= match.state.oversPerInnings) return 'no-over';
    // In the last over of a match, "over 1 of innings 1" means the next match's, which has not started.
    const ahead = guess.innings === 1 && guess.over === 0 ? nextOver(match.state).round : undefined;
    if (!ahead && hasStarted(match.state, guess.innings, guess.over)) return 'locked';
    // The unique key on the table decides duplicates, so two quick taps cannot both get in.
    const { rows: [saved] } = await tx.query<Prediction>(
      `INSERT INTO predictions (match_id, user_id, round, innings, over_no, bucket) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT DO NOTHING RETURNING ${FIELDS}`,
      [matchId, userId, ahead ?? match.state.round, guess.innings, guess.over, guess.bucket]);
    return saved ?? 'duplicate';
  });
}

/** Give out points when an over ends. Runs in the same transaction as the ball that ended it. */
export async function scorePredictions(tx: pg.PoolClient, ball: BallEvent) {
  if (!ball.overComplete && !ball.inningsComplete) return;
  const { rows: [over] } = await tx.query<{ runs: number }>(
    `SELECT sum((event->>'totalRuns')::int)::int AS runs FROM balls
      WHERE match_id = $1 AND round = $2 AND innings = $3 AND (event->>'over')::int = $4`,
    [ball.matchId, ball.round, ball.innings, ball.over]);
  const points = BUCKETS.map((bucket) => pointsFor(bucket, over!.runs));
  const scored = await tx.query(
    `UPDATE predictions p SET points = worth.points
       FROM unnest($5::text[], $6::int[]) AS worth(bucket, points)
      WHERE p.bucket = worth.bucket AND p.match_id = $1 AND p.round = $2 AND p.innings = $3 AND p.over_no = $4`,
    [ball.matchId, ball.round, ball.innings, ball.over, BUCKETS, points]);
  if (ball.inningsComplete) {
    // The innings ended early, so later overs will never be bowled. Guesses for them earn nothing.
    await tx.query(
      `UPDATE predictions SET points = 0
        WHERE match_id = $1 AND round = $2 AND innings = $3 AND points IS NULL`,
      [ball.matchId, ball.round, ball.innings]);
  }
  if (scored.rowCount) await notify(tx, { type: 'leaderboard', matchId: ball.matchId });
}

export async function myPredictions(pool: pg.Pool, matchId: string, userId: string): Promise<Prediction[]> {
  const { rows } = await pool.query<Prediction>(
    `SELECT ${FIELDS} FROM predictions WHERE match_id = $1 AND user_id = $2 ORDER BY id DESC LIMIT 50`, [matchId, userId]);
  return rows;
}

export interface GuessSplit { innings: number; over: number; counts: Partial<Record<Bucket, number>> }

/**
 * How many fans chose each range for the latest over. The over comes from the last ball bowled, not from
 * the caller, so it has always started and nobody can see the crowd's guesses before making their own.
 */
export async function guessSplit(pool: pg.Pool, matchId: string): Promise<GuessSplit | null> {
  const { rows } = await pool.query<GuessSplit>(
    `SELECT b.innings, b.over, coalesce(
              (SELECT jsonb_object_agg(g.bucket, g.n) FROM (
                 SELECT bucket, count(*) AS n FROM predictions
                  WHERE match_id = $1 AND round = b.round AND innings = b.innings AND over_no = b.over GROUP BY bucket) g), '{}') AS counts
       FROM (SELECT round, innings, (event->>'over')::int AS over FROM balls
              WHERE match_id = $1 ORDER BY seq DESC LIMIT 1) b`, [matchId]);
  return rows[0] ?? null;
}

export interface LeaderboardRow { rank: number; userId: string; name: string; points: number; predictions: number; correct: number }
/** The match being played now, apart from every match before it. `round` says which one it is. */
export interface MatchBoard { round: number; leaderboard: LeaderboardRow[] }

// Every fan who has guessed, with their rank. Equal points share a rank. $2 is one round, or null for all.
const RANKED = `SELECT rank() OVER (ORDER BY coalesce(sum(p.points), 0) DESC)::int AS rank,
          u.id AS "userId", u.name,
          coalesce(sum(p.points), 0)::int AS points,
          count(*)::int AS predictions,
          (count(*) FILTER (WHERE p.points = 10))::int AS correct,
          min(p.id) AS joined
     FROM predictions p JOIN users u ON u.id = p.user_id
    WHERE p.match_id = $1 AND ($2::int IS NULL OR p.round = $2) GROUP BY u.id`;
const ROW = 'rank, "userId", name, points, predictions, correct';

/** The top 50. A fan appears as soon as they predict. */
export async function leaderboard(pool: pg.Pool, matchId: string, round: number | null = null) {
  const { rows } = await pool.query<LeaderboardRow>(`SELECT ${ROW} FROM (${RANKED}) b ORDER BY rank, joined LIMIT 50`, [matchId, round]);
  return rows;
}

/** One fan's own row, however far down they are, or null before their first guess. */
export async function leaderboardRow(pool: pg.Pool, matchId: string, userId: string, round: number | null = null) {
  const { rows } = await pool.query<LeaderboardRow>(`SELECT ${ROW} FROM (${RANKED}) b WHERE "userId" = $3`, [matchId, round, userId]);
  return rows[0] ?? null;
}

/**
 * The round of the newest ball. The match state is already on to the next round when a match ends, and
 * then the final points would never be seen.
 */
export async function roundNow(pool: pg.Pool, matchId: string): Promise<number> {
  const { rows } = await pool.query<{ round: number }>('SELECT round FROM balls WHERE match_id = $1 ORDER BY seq DESC LIMIT 1', [matchId]);
  return rows[0]?.round ?? 1;
}

export async function matchBoard(pool: pg.Pool, matchId: string): Promise<MatchBoard> {
  const round = await roundNow(pool, matchId);
  return { round, leaderboard: await leaderboard(pool, matchId, round) };
}
