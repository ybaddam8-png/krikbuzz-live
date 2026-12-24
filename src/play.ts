import { applyBall, bowlingTeam, type BallEvent, type MatchState } from './scoring.js';
import { nextDelivery, rngFor, type Outcome, type Rng } from './simulator.js';

/** How a ball was bowled and hit. Only the words use it: the score is already decided when it is drawn. */
export interface Play {
  length: 'yorker' | 'full' | 'good length' | 'short' | null; // null for a wide
  shot: Shot | 'defend' | 'leave' | null; // null when the bat played no part
  place: string | null;
  fielder: string | null; // who stopped it, caught it, or made the run-out
}
export type Shot = keyof typeof SHOTS;

// Each shot suits some lengths and some places: `near` is inside the circle, `far` is by the rope.
const SHOTS = {
  drive: { lengths: ['full', 'good length'], near: ['cover', 'mid-off', 'mid-on'], far: ['long off', 'long on', 'deep cover'] },
  pull: { lengths: ['short'], near: ['mid-wicket', 'square leg'], far: ['deep mid-wicket', 'deep square leg'] },
  cut: { lengths: ['short'], near: ['point', 'gully'], far: ['deep point', 'third man'] },
  flick: { lengths: ['yorker', 'full', 'good length'], near: ['mid-wicket', 'square leg'], far: ['deep mid-wicket', 'fine leg'] },
  sweep: { lengths: ['full', 'good length'], near: ['square leg'], far: ['deep square leg', 'fine leg'] },
} as const;
const HITS = Object.keys(SHOTS) as Shot[];
const HOW_OFTEN: Shot[] = ['drive', 'drive', 'drive', 'pull', 'pull', 'cut', 'cut', 'flick', 'flick', 'sweep'];
const DEFENDED_TO = ['cover', 'mid-off', 'mid-on', 'point'];
const LENGTHS = ['yorker', 'full', 'good length', 'short'] as const;

export const FAR = new Set<string>(HITS.flatMap((shot) => [...SHOTS[shot].far]));
export const PLACES = [...new Set<string>([...FAR, ...HITS.flatMap((shot) => [...SHOTS[shot].near])])];
export const OFF_SIDE = new Set(['cover', 'deep cover', 'mid-off', 'long off', 'point', 'deep point', 'gully', 'third man']);

/** `fielding` is the bowling side, keeper first. */
export function playOf(b: BallEvent, fielding: string[], rng: Rng): Play {
  const pick = <T>(list: readonly T[]): T => list[Math.floor(rng() * list.length)]!;
  const keeper = fielding[0]!;
  const someone = () => pick(fielding.filter((name) => name !== keeper && name !== b.bowler));
  const unhit = (length: Play['length']): Play => ({ length, shot: null, place: null, fielder: null });

  if (b.extraType === 'wide') return unhit(null);
  if (b.extraType === 'bye' || b.extraType === 'legbye') return unhit(pick(LENGTHS));
  if (b.wicket?.kind === 'stumped') return { ...unhit(pick(['full', 'good length'])), fielder: keeper };
  if (b.wicket?.kind === 'bowled' || b.wicket?.kind === 'lbw') return unhit(pick(['yorker', 'full', 'good length']));

  const hit = (zone: 'near' | 'far' | 'any', fielder: string | null): Play => {
    const shot = pick(HOW_OFTEN);
    const { lengths, near, far } = SHOTS[shot];
    const places: readonly string[] = zone === 'near' ? near : zone === 'far' ? far : [...near, ...far];
    return { length: pick(lengths), shot, place: pick(places), fielder };
  };
  if (b.wicket) {
    const { kind, fielder } = b.wicket;
    // The keeper catches behind the bat, so no place is named.
    if (kind === 'caught') return fielder === keeper ? { ...hit('near', keeper), place: null } : hit('any', fielder);
    return hit('near', fielder);
  }
  if (b.batRuns >= 4) return hit('far', null);
  if (b.batRuns >= 2) return hit('far', someone());
  if (b.batRuns === 1) return hit('any', someone());

  // No run. Nobody leaves or blocks a free hit.
  const roll = b.freeHit ? 1 : rng();
  if (roll < 0.15) return { ...unhit(pick(['full', 'good length', 'short'])), shot: 'leave' };
  if (roll < 0.6) return { length: pick(['yorker', 'full', 'good length']), shot: 'defend', place: pick(DEFENDED_TO), fielder: someone() };
  return hit('near', someone());
}

/**
 * Bowl the next ball of a seeded match. The commentary planner and the live match both use this, so
 * they always agree. The play has its own random numbers (":play"), so it cannot change a score.
 */
export function nextBall(s: MatchState, matchId: string, seed: string, forced?: Outcome): { event: BallEvent; next: MatchState } {
  const seq = s.lastSeq + 1;
  const { event, next } = applyBall(s, matchId, nextDelivery(s, rngFor(seed, seq), forced));
  return { event: { ...event, play: playOf(event, bowlingTeam(s).players, rngFor(`${seed}:play`, seq)) }, next };
}
