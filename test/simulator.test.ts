import { expect, it } from 'vitest';
import { applyBall, buildScorecard, newMatch, type BallEvent } from '../src/scoring.js';
import { nextDelivery, OUTCOMES } from '../src/simulator.js';
import { TEAMS } from '../src/teams.js';

// A small seeded generator, so a failure can be repeated.
function seeded(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 2 ** 32;
    return seed / 2 ** 32;
  };
}

it('plays 200 full matches where every total agrees with its balls', () => {
  const rng = seeded(7);
  let state = newMatch(TEAMS, 20);
  let innings: BallEvent[] = [];
  const totals: number[] = [];
  while (state.round <= 200) {
    const { event, next } = applyBall(state, 'demo', nextDelivery(state, rng));
    innings.push(event);
    if (event.freeHit && event.wicket) expect(event.wicket.kind).toBe('runout');
    if (event.inningsComplete) {
      const card = buildScorecard(innings);
      const { score } = event;
      const legal = innings.filter((b) => b.legal).length;
      expect(score.runs).toBe(innings.reduce((n, b) => n + b.totalRuns, 0));
      expect(card.batting.reduce((n, b) => n + b.runs, 0) + card.extras).toBe(score.runs);
      expect(card.batting.filter((b) => b.out)).toHaveLength(score.wickets);
      expect(score.overs).toBe(`${Math.floor(legal / 6)}.${legal % 6}`);
      expect(legal).toBeLessThanOrEqual(120);
      expect(score.wickets).toBeLessThanOrEqual(10);
      totals.push(score.runs);
      innings = [];
    }
    state = next;
  }
  const average = totals.reduce((a, b) => a + b) / totals.length;
  console.log(`average innings: ${average.toFixed(0)}`);
  expect(average).toBeGreaterThan(120);
  expect(average).toBeLessThan(210);
});

it('takes a wicket about once in twenty balls', () => {
  const rng = seeded(11);
  const state = newMatch(TEAMS, 20);
  let wickets = 0;
  for (let i = 0; i < 20_000; i++) if (nextDelivery(state, rng).wicket) wickets++;
  expect(wickets / 20_000).toBeGreaterThan(0.045);
  expect(wickets / 20_000).toBeLessThan(0.055);
});

it('bowls exactly the outcome a test asks for', () => {
  const state = newMatch(TEAMS, 20);
  for (const outcome of OUTCOMES) {
    const ball = nextDelivery(state, seeded(1), outcome);
    if (outcome === 'four') expect(ball.batRuns).toBe(4);
    if (outcome === 'six') expect(ball.batRuns).toBe(6);
    if (outcome === 'wide' || outcome === 'noball') expect(ball.extraType).toBe(outcome);
    expect(ball.wicket !== null).toBe(outcome === 'wicket');
  }
});
