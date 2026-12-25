// The chance of the chasing side winning, worked out exactly from the simulator's odds.
// It is not a guess and no AI is involved.
import { NOBALL_BAT_RUNS, WEIGHTS } from './odds.js';

const p = (outcome: keyof typeof WEIGHTS) => WEIGHTS[outcome] / 100;
const WICKET = p('wicket');
// Deliveries that use up one of the balls left: the runs, and how likely each is.
const LEGAL_RUNS = [0, 1, 2, 3, 4, 6];
const LEGAL_CHANCE = [p('dot'), p('single') + p('bye') + p('legbye'), p('two'), p('three'), p('four'), p('six')];
// Wides and no-balls add runs but the ball is bowled again.
const EXTRA_RUNS = [1, ...NOBALL_BAT_RUNS.map((n) => 1 + n.runs)];
const EXTRA_CHANCE = [p('wide'), ...NOBALL_BAT_RUNS.map((n) => p('noball') * n.chance)];

/** A chance as a fan reads it. While the match is alive nothing is certain, so it is never 0% or 100%. */
export const percent = (chance: number) => (chance < 0.01 ? '<1%' : chance > 0.99 ? '>99%' : `${Math.round(chance * 100)}%`);

/** `need` is the runs still needed to win. Falling exactly one short is a tie. */
export function chaseChance(need: number, ballsLeft: number, wicketsLeft: number): { win: number; tie: number } {
  if (need <= 0) return { win: 1, tie: 0 };
  return { win: solve(need, ballsLeft, wicketsLeft, 0), tie: solve(need, ballsLeft, wicketsLeft, 1) };
}

/**
 * Dynamic programming: the answer with b balls left comes from the answers with b - 1 balls left.
 * `tied` picks the question: the chance of winning (0), or of finishing level (1).
 */
function solve(need: number, ballsLeft: number, wicketsLeft: number, tied: 0 | 1): number {
  const won = 1 - tied;
  // A table of answers by wickets left (w) and runs still needed (r), kept flat so a phone is quick.
  const width = need + 1;
  let previous = new Float64Array((wicketsLeft + 1) * width);
  for (let w = 0; w <= wicketsLeft; w++) {
    previous[w * width] = won;
    previous[w * width + 1] = tied; // no balls or wickets left and one run short: level
  }
  // Row 0 (all out) and column 0 (won) never change, so both tables start as copies.
  let current = previous.slice();
  for (let b = 1; b <= ballsLeft; b++) {
    for (let w = 1; w <= wicketsLeft; w++) {
      const row = w * width;
      // r goes upwards, because a wide or no-ball needs the answer for fewer runs with as many balls.
      for (let r = 1; r <= need; r++) {
        let total = WICKET * previous[row - width + r]!;
        for (let i = 0; i < LEGAL_RUNS.length; i++) {
          const runs = LEGAL_RUNS[i]!;
          total += LEGAL_CHANCE[i]! * (runs >= r ? won : previous[row + r - runs]!);
        }
        for (let i = 0; i < EXTRA_RUNS.length; i++) {
          const runs = EXTRA_RUNS[i]!;
          total += EXTRA_CHANCE[i]! * (runs >= r ? won : current[row + r - runs]!);
        }
        current[row + r] = total;
      }
    }
    [previous, current] = [current, previous];
  }
  return previous[wicketsLeft * width + need]!;
}
