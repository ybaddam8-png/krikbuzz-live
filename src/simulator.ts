import { createHash } from 'node:crypto';
import { NOBALL_BAT_RUNS, OUTCOMES, WEIGHTS, type Outcome } from './odds.js';
import { bowlingTeam, type Delivery, type MatchState, type WicketKind } from './scoring.js';

export type Rng = () => number; // 0 <= n < 1, like Math.random

/**
 * The random numbers for one ball. The same seed and seq always give the same delivery, so the
 * commentary planner can work out the next balls. The seed is secret, so fans cannot.
 */
export function rngFor(seed: string, seq: number): Rng {
  let n = 0;
  return () => createHash('sha256').update(`${seed}:${seq}:${n++}`).digest().readUInt32BE() / 2 ** 32;
}

export { OUTCOMES, type Outcome };

function pickOutcome(rng: Rng): Outcome {
  let roll = rng() * 100;
  for (const outcome of OUTCOMES) {
    roll -= WEIGHTS[outcome];
    if (roll < 0) return outcome;
  }
  return 'dot';
}

const BAT_RUNS: Partial<Record<Outcome, number>> = { single: 1, two: 2, three: 3, four: 4, six: 6 };

/** Invent the next delivery. Pass an outcome to force one. */
export function nextDelivery(s: MatchState, rng: Rng, forced?: Outcome): Delivery {
  const outcome = forced ?? pickOutcome(rng);
  const plain: Delivery = { batRuns: BAT_RUNS[outcome] ?? 0, extraType: null, extraRuns: 0, wicket: null };

  switch (outcome) {
    case 'wide':
      return { ...plain, extraType: 'wide', extraRuns: 1 };
    case 'noball':
      return { ...plain, extraType: 'noball', extraRuns: 1, batRuns: pickNoballRuns(rng()) };
    case 'bye':
    case 'legbye':
      return { ...plain, extraType: outcome, extraRuns: 1 };
    case 'wicket':
      return { ...plain, wicket: pickWicket(s, rng) };
    default:
      return plain;
  }
}

function pickNoballRuns(roll: number): number {
  for (const { runs, chance } of NOBALL_BAT_RUNS) {
    roll -= chance;
    if (roll < 0) return runs;
  }
  return 0;
}

function pickWicket(s: MatchState, rng: Rng): Delivery['wicket'] {
  const roll = rng();
  // On a free hit the batter can only be run out.
  const kind: WicketKind =
    s.freeHit ? 'runout' : roll < 0.58 ? 'caught' : roll < 0.78 ? 'bowled' : roll < 0.9 ? 'lbw' : roll < 0.96 ? 'runout' : 'stumped';
  const side = bowlingTeam(s).players;
  if (kind === 'bowled' || kind === 'lbw') return { kind, fielder: null };
  // players[0] keeps wicket. Fielders come from the non-bowlers, so nobody catches their own bowling.
  return { kind, fielder: kind === 'stumped' ? side[0]! : side[Math.floor(rng() * 6)]! };
}
