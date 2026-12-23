import { changesEnds, type BallEvent, type BattingLine } from '../../src/scoring.js';

/** Who faces the next ball, or null when that is a new batter or the innings is over. */
export function onStrike(last: BallEvent): string | null {
  if (last.inningsComplete) return null;
  if (changesEnds(last)) return last.nonStriker;
  return last.wicket ? null : last.striker;
}

export type Filter = 'All' | 'Wickets' | 'Boundaries';

export const isShown = (b: BallEvent, filter: Filter) =>
  filter === 'All' || (filter === 'Wickets' ? b.wicket !== null : b.batRuns >= 4);

/** The short mark in the circle, the words a screen reader says, and the colour. */
export function markOf(b: BallEvent): { short: string; words: string; tone: 'wicket' | 'six' | 'four' | 'plain' } {
  if (b.wicket) return { short: 'W', words: 'wicket', tone: 'wicket' };
  const tone = b.batRuns === 6 ? 'six' : b.batRuns === 4 ? 'four' : 'plain';
  const runs = `${b.totalRuns} run${b.totalRuns === 1 ? '' : 's'}`;
  switch (b.extraType) {
    case 'wide': return { short: 'wd', words: 'wide', tone };
    case 'noball': return { short: b.batRuns ? `nb${b.batRuns}` : 'nb', words: `no-ball, ${runs}`, tone };
    case 'bye': return { short: 'b1', words: 'one bye', tone };
    case 'legbye': return { short: 'lb1', words: 'one leg-bye', tone };
    default: return { short: String(b.batRuns), words: b.batRuns ? runs : 'no run', tone };
  }
}

/** The way a scorecard writes a dismissal, for example "c Arjun Reddy b Dev Sawant". */
export function howOut({ out, bowler, fielder }: Pick<BattingLine, 'out' | 'bowler' | 'fielder'>): string {
  switch (out) {
    case 'caught': return `c ${fielder} b ${bowler}`;
    case 'bowled': return `b ${bowler}`;
    case 'lbw': return `lbw b ${bowler}`;
    case 'stumped': return `st ${fielder} b ${bowler}`;
    case 'runout': return `run out (${fielder})`;
    default: return 'not out';
  }
}
