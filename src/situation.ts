import type { BallEvent } from './scoring.js';

// What the ball did to the match, as the second half of what a commentator says: "The Hawks need 85 from 38 balls."
// Every figure is counted here from the balls. The AI writes none of it.

const surname = (name: string) => name.split(' ').at(-1)!;
const side = (team: string) => `the ${team.split(' ').at(-1)!}`;
const some = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const capital = (text: string) => text[0]!.toUpperCase() + text.slice(1);
const ORDINAL = ['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];

/** A kind of sentence, whether it is true now, and the ways to say it, which take turns. */
type Option = [kind: string, isTrue: unknown, ...words: string[]];

/** A sentence for about three balls in four, by the ball's seq. A ball knows only what came before it, so a rewound match reads the same. */
export function situations(balls: BallEvent[], oversPerInnings: number): Map<number, string> {
  const said = new Map<number, string>();
  const newBatter = () => ({ runs: 0, balls: 0, fours: 0, sixes: 0 });
  const newInnings = () => ({
    bat: new Map<string, ReturnType<typeof newBatter>>(),
    bowl: new Map<string, { runs: number; wickets: number; balls: number }>(),
    stand: { runs: 0, balls: 0 },
    over: 0, // runs from this over so far
    legal: 0,
    extras: 0,
    dots: 0, // in a row
    sinceBoundary: 0,
    inARow: 0, // balls in a row that had a sentence
    last: new Map<string, number>(), // when each kind of sentence was last used
    used: new Map<string, number>(), // and how often
  });
  let s = newInnings();

  for (const [i, b] of balls.entries()) {
    if (balls[i - 1]?.innings !== b.innings || balls[i - 1]?.round !== b.round) s = newInnings();
    if (balls[i - 1]?.over !== b.over) s.over = 0;
    const batter = s.bat.get(b.striker) ?? newBatter();
    const bowler = s.bowl.get(b.bowler) ?? { runs: 0, wickets: 0, balls: 0 };
    s.bat.set(b.striker, batter);
    s.bowl.set(b.bowler, bowler);
    const faced = b.extraType === 'wide' ? 0 : 1;
    batter.runs += b.batRuns;
    batter.balls += faced;
    if (b.batRuns === 4) batter.fours++;
    if (b.batRuns === 6) batter.sixes++;
    s.stand.runs += b.totalRuns;
    s.stand.balls += faced;
    bowler.runs += b.batRuns + (b.legal ? 0 : b.extraRuns);
    if (b.wicket && b.wicket.kind !== 'runout') bowler.wickets++;
    if (b.legal) { s.legal++; bowler.balls++; }
    s.over += b.totalRuns;
    s.extras += b.extraRuns;
    s.dots = b.totalRuns || b.wicket ? 0 : s.dots + 1;
    const wait = s.sinceBoundary;
    s.sinceBoundary = b.batRuns >= 4 ? 0 : wait + 1;

    const name = surname(b.striker);
    const by = surname(b.bowler);
    const team = side(b.battingTeam);
    const left = oversPerInnings * 6 - s.legal;
    const need = b.score.target ? b.score.target - b.score.runs : 0;
    const chasing = need > 0 && left > 0;
    const isBig = b.batRuns >= 4;
    const hits = b.batRuns === 6 ? batter.sixes : batter.fours;
    const score = b.score.wickets ? `${b.score.runs} for ${b.score.wickets}` : `${b.score.runs} without loss`;
    const perOver = (runs: number, legal: number) => ((runs * 6) / legal).toFixed(1);
    const needs = [`${capital(team)} need ${need} from ${some(left, 'ball')}.`, `They still need ${need} from ${some(left, 'ball')}.`];

    const gone = b.wicket && (s.bat.get(b.wicket.batter) ?? newBatter());
    // The first of these that is true, and was not said a moment ago, is always said.
    const first: Option[] = b.wicket ? [
      ['bowler', bowler.wickets >= 2 && bowler.wickets !== 5 && b.wicket.kind !== 'runout' && b.seq % 2, `That is ${bowler.wickets} wickets for ${by}, and ${team} are ${score}.`],
      ['gone', true, `${surname(b.wicket.batter)} goes ${gone!.runs === 0 ? 'without scoring' : gone!.runs === 1 ? 'for just 1' : `for ${gone!.runs} off ${some(gone!.balls, 'ball')}`}, and ${team} are ${score}.`],
    ] : [
      ['dots', s.dots === 3 || s.dots === 5, `That is ${s.dots === 3 ? 'three' : 'five'} balls in a row without a run.`],
      ['need', chasing && left <= 30, ...needs],
      ['wait', isBig && wait >= 12, `That is the first boundary for ${wait} balls.`],
      ['over', isBig && s.over >= 12, `${s.over} runs from this over already.`, `That makes it ${s.over} from the over.`],
    ];
    // Of these, the kind that was said longest ago.
    const then: Option[] = [
      ['start', b.batRuns && batter.runs === b.batRuns, `${name} is up and running.`, `${name} is off the mark.`],
      ['hits', isBig && hits >= 2 && hits <= 10, `That is the ${ORDINAL[hits]} ${b.batRuns === 6 ? 'six' : 'four'} for ${name}.`],
      ['extras', b.extraRuns && s.extras >= 3, `That is ${s.extras} extras in the innings now.`],
      ['need', chasing, ...needs],
      ['stand', s.stand.balls >= 12 && s.stand.runs >= 15, `These two have put on ${s.stand.runs} from ${s.stand.balls} balls.`, `The partnership is worth ${s.stand.runs} now.`],
      ['batter', b.batRuns && batter.balls >= 3 && batter.runs > b.batRuns, isBig ? `${name} moves on to ${batter.runs} from ${batter.balls} balls.` : `${name} has ${batter.runs} from ${batter.balls} balls.`],
      ['bowler', bowler.wickets, `${by} has ${some(bowler.wickets, 'wicket')} for ${some(bowler.runs, 'run')}.`],
      ['bowling', !isBig && bowler.balls >= 6 && bowler.runs <= bowler.balls, `Only ${bowler.runs} from ${bowler.balls} balls by ${by}.`, `${by} is keeping it tight: ${bowler.runs} from ${bowler.balls} balls.`],
      ['bowling', bowler.balls >= 6 && bowler.runs >= bowler.balls * 2, `${by} has gone for ${bowler.runs} in ${bowler.balls} balls.`],
      ['wait', s.sinceBoundary >= 15, `No boundary for ${s.sinceBoundary} balls now.`],
      ['rate', !b.score.target && s.legal >= 12, `${capital(team)} are going at ${perOver(b.score.runs, s.legal)} an over.`, `The run rate is ${perOver(b.score.runs, s.legal)}.`],
      ['asked', chasing && left >= 12 && need * 6 >= left * 5, // a rate under 5 is an easy chase, and sounds silly
        `They need ${perOver(need, left)} an over from here.`, `The rate they need is ${perOver(need, left)}.`],
      ['score', b.totalRuns, `${capital(team)} are ${score}.`, `That makes it ${score}.`],
    ];
    const when = (kind: string) => s.last.get(kind) ?? -Infinity;
    const canSay = ([kind, isTrue]: Option) => isTrue && i - when(kind) >= 4;
    const pick = b.matchComplete ? undefined
      : b.wicket ? first.find(canSay) ?? first.at(-1)!
        : first.find(canSay) ?? (s.inARow < 3 || isBig ? then.filter(canSay).toSorted((x, y) => when(x[0]) - when(y[0]) || 0)[0] : undefined);
    if (pick) {
      const [kind, , ...words] = pick;
      const turn = s.used.get(kind) ?? 0;
      said.set(b.seq, words[turn % words.length]!);
      s.used.set(kind, turn + 1);
      s.last.set(kind, i);
      s.inARow++;
    } else s.inARow = 0;
    if (b.wicket) s.stand = { runs: 0, balls: 0 };
  }
  return said;
}

/** What a commentator would call out: a batter's or a pair's fifty and hundred, a bowler's five, and every fifty for the team. By the seq of the ball. */
export function milestones(balls: BallEvent[]): Map<number, string> {
  const said = new Map<number, string>();
  const sums = new Map<string, number>();
  /** Adds to a running count and gives the mark it has just reached, or 0. */
  const passed = (key: string, more: number, step: number) => {
    const before = sums.get(key) ?? 0;
    sums.set(key, before + more);
    return Math.floor((before + more) / step) > Math.floor(before / step) ? Math.floor((before + more) / step) * step : 0;
  };
  for (const b of balls) {
    const faced = passed(`${b.innings} faced ${b.striker}`, b.extraType === 'wide' ? 0 : 1, 1);
    const batter = passed(`${b.innings} bat ${b.striker}`, b.batRuns, 50);
    const stand = passed(`${b.innings} pair ${b.score.wickets - (b.wicket ? 1 : 0)}`, b.totalRuns, 50);
    const team = passed(`${b.innings} team`, b.totalRuns, 50);
    const five = b.wicket && b.wicket.kind !== 'runout' ? passed(`${b.innings} bowl ${b.bowler}`, 1, 5) : 0;
    const lines = [
      batter && `${batter} up for ${b.striker}, off ${faced} ball${faced === 1 ? '' : 's'}.`,
      five && `${five} wickets for ${b.bowler}.`,
      stand && `${stand} partnership between ${b.striker} and ${b.nonStriker}.`,
      team && team !== stand && `${team} up for ${b.battingTeam}.`,
    ].filter(Boolean);
    if (lines.length) said.set(b.seq, lines.join(' '));
  }
  return said;
}
