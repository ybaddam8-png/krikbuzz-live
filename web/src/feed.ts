import type { LiveBall } from '../../src/matches.js';

export interface Feed {
  balls: LiveBall[]; // every ball of the current match, oldest first
  lastResult: string | null; // how the previous match ended
}

export const emptyFeed: Feed = { balls: [], lastResult: null };

/** Add new balls in order. Repeats are ignored, and a new round starts a fresh match. */
export function addBalls(feed: Feed, incoming: LiveBall[]): Feed {
  let { balls, lastResult } = feed;
  for (const ball of incoming) {
    const last = balls.at(-1);
    if (last && ball.seq <= last.seq) continue;
    if (last && ball.round !== last.round) {
      lastResult = last.result ?? lastResult;
      balls = [ball];
    } else {
      balls = [...balls, ball];
    }
  }
  return { balls, lastResult };
}

/** The over a fan can guess now, or null in the last over of a match. The server has the final say. */
export function openOver(last: LiveBall, oversPerInnings: number): { round: number; innings: number; over: number } | null {
  const { round, innings } = last;
  if (last.matchComplete) return { round: round + 1, innings: 1, over: 0 };
  if (!last.inningsComplete && last.over + 1 < oversPerInnings) return { round, innings, over: last.over + 1 };
  return innings === 1 ? { round, innings: 2, over: 0 } : null;
}

/** 1, 2, 4 ... up to 15 seconds, spread out so a crowd does not reconnect at the same moment. */
export const retryDelay = (attempt: number, random = Math.random()) =>
  Math.min(1000 * 2 ** attempt, 15_000) * (0.5 + random / 2);
