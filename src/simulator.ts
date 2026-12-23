import { createHash } from 'node:crypto';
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

/** Everything one ball can bring. Tests force one by name. The API never does. */
export const OUTCOMES = ['dot', 'single', 'two', 'three', 'four', 'six', 'wide', 'noball', 'bye', 'legbye', 'wicket'] as const;
export type Outcome = (typeof OUTCOMES)[number];

// Rough T20 frequencies, in percent. They add up to 100.
const WEIGHTS: Record<Outcome, number> = {
  dot: 31, single: 36, two: 7, three: 0.5, four: 11, six: 5, wide: 2.5, noball: 0.5, bye: 0.5, legbye: 1, wicket: 5,
};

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
      return { ...plain, extraType: 'noball', extraRuns: 1, batRuns: rng() < 0.3 ? 4 : rng() < 0.5 ? 1 : 0 };
    case 'bye':
    case 'legbye':
      return { ...plain, extraType: outcome, extraRuns: 1 };
    case 'wicket':
      return { ...plain, wicket: pickWicket(s, rng) };
    default:
      return plain;
  }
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
