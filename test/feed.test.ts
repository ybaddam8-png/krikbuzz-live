import { expect, it } from 'vitest';
import { lookAhead } from '../src/commentary.js';
import type { LiveBall } from '../src/matches.js';
import { nextOver } from '../src/predictions.js';
import { applyBall, newMatch } from '../src/scoring.js';
import { nextDelivery, rngFor } from '../src/simulator.js';
import { TEAMS } from '../src/teams.js';
import { addBalls, emptyFeed, openOver, retryDelay } from '../web/src/feed.js';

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
it('opens the same over for guesses as the server does, on every ball', () => {
  let state = newMatch(TEAMS, 3);
  for (let i = 0; i < 300; i++) {
    const { event, next } = applyBall(state, 'demo', nextDelivery(state, rngFor('open', state.lastSeq + 1)));
    const server = nextOver(next);
    expect(openOver(event as LiveBall, 3)).toEqual(server && { round: next.round, ...server });
    state = next;
  }
});
