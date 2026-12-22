import { expect, it } from 'vitest';
import { lookAhead } from '../src/commentary.js';
import type { LiveBall } from '../src/matches.js';
import { newMatch } from '../src/scoring.js';
import { TEAMS } from '../src/teams.js';
import { addBalls, emptyFeed, retryDelay } from '../web/src/feed.js';

const balls = lookAhead(newMatch(TEAMS, 1), 'feed', 'demo', 60)
  .map((b): LiveBall => ({ ...b, at: 0, commentary: '', commentarySource: 'template' }));

it('ignores repeated balls after a reconnect', () => {
  const first = addBalls(emptyFeed, balls.slice(0, 4));
  expect(addBalls(first, balls.slice(2, 6)).balls.map((b) => b.seq)).toEqual([1, 2, 3, 4, 5, 6]);
});
it('starts again with each new match and remembers the last result', () => {
  const feed = addBalls(emptyFeed, balls);
  const round = balls.at(-1)!.round;
  expect(round).toBeGreaterThan(1);
  expect(feed.balls.every((b) => b.round === round)).toBe(true);
  expect(feed.lastResult).toBe(balls.findLast((b) => b.round === round - 1)!.result);
});
it('waits longer after each failure, up to 15 seconds', () => {
  expect([0, 1, 2, 10].map((n) => retryDelay(n, 1))).toEqual([1000, 2000, 4000, 15_000]);
  expect(retryDelay(0, 0)).toBe(500);
});
