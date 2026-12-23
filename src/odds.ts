// How often each thing happens. The simulator bowls with these, and the win chance is worked out
// from the same numbers, so the two cannot disagree.

/** Everything one ball can bring. Tests force one by name. The API never does. */
export const OUTCOMES = ['dot', 'single', 'two', 'three', 'four', 'six', 'wide', 'noball', 'bye', 'legbye', 'wicket'] as const;
export type Outcome = (typeof OUTCOMES)[number];

// Rough T20 frequencies, in percent. They add up to 100.
export const WEIGHTS: Record<Outcome, number> = {
  dot: 31, single: 36, two: 7, three: 0.5, four: 11, six: 5, wide: 2.5, noball: 0.5, bye: 0.5, legbye: 1, wicket: 5,
};

/** Runs off the bat from a no-ball, and how often. */
export const NOBALL_BAT_RUNS = [{ runs: 4, chance: 0.3 }, { runs: 1, chance: 0.35 }, { runs: 0, chance: 0.35 }] as const;
