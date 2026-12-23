import { expect, it } from 'vitest';
import { chaseChance } from '../src/chance.js';
import { applyBall, newMatch, type MatchState } from '../src/scoring.js';
import { nextDelivery, rngFor } from '../src/simulator.js';
import { TEAMS } from '../src/teams.js';

it('knows the finished cases', () => {
  expect(chaseChance(0, 6, 3)).toEqual({ win: 1, tie: 0 });
  expect(chaseChance(5, 0, 3)).toEqual({ win: 0, tie: 0 });
  expect(chaseChance(1, 0, 3)).toEqual({ win: 0, tie: 1 }); // one short of winning is level
  expect(chaseChance(1, 6, 0)).toEqual({ win: 0, tie: 1 });
});

it('agrees with the simulator playing the same finish 20,000 times', () => {
  const start: MatchState = { ...newMatch(TEAMS, 20), innings: 2, target: 150, runs: 126, wickets: 7, legalBalls: 102 };
  let wins = 0, ties = 0;
  const matches = 20_000;
  for (let m = 0; m < matches; m++) {
    const rng = rngFor('win-chance-test', m);
    let state = start;
    for (;;) {
      const { event, next } = applyBall(state, 'demo', nextDelivery(state, rng));
      if (event.matchComplete) {
        if (event.score.runs >= 150) wins++;
        else if (event.score.runs === 149) ties++;
        break;
      }
      state = next;
    }
  }
  const exact = chaseChance(24, 18, 3);
  expect(exact.win).toBeGreaterThan(0.2);
  expect(Math.abs(exact.win - wins / matches)).toBeLessThan(0.012);
  expect(Math.abs(exact.tie - ties / matches)).toBeLessThan(0.006);
});
