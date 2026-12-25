import type { BallEvent } from './scoring.js';

// What the ball did to the match, as the second half of what a commentator says: "The Hawks need 85 from 38 balls."
// Every figure is counted here from the balls. The AI writes none of it.

const surname = (name: string) => name.split(' ').at(-1)!;
const side = (team: string) => `the ${team.split(' ').at(-1)!}`;
const some = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const capital = (text: string) => text[0]!.toUpperCase() + text.slice(1);

/** A sentence for each ball that has one, by its seq. A ball knows only what came before it, so a rewound match reads the same. */
export function situations(balls: BallEvent[], oversPerInnings: number): Map<number, string> {
  const said = new Map<number, string>();
  let innings = 0;
  let bat = new Map<string, { runs: number; balls: number }>();
  let bowl = new Map<string, { runs: number; wickets: number }>();
  let stand = { runs: 0, balls: 0 };
  let over = 0; // runs from this over so far
  let legal = 0;
  let dots = 0; // in a row
  let sinceBoundary = 0;
  let quiet = 0; // balls since the last sentence
  const last = new Map<string, number>(); // when each kind of sentence was last used

  for (const [i, b] of balls.entries()) {
    if (b.innings !== innings) {
      innings = b.innings;
      [bat, bowl, stand, legal, dots, sinceBoundary, quiet] = [new Map(), new Map(), { runs: 0, balls: 0 }, 0, 0, 0, 0];
      last.clear();
    }
    if (balls[i - 1]?.over !== b.over || balls[i - 1]?.innings !== b.innings) over = 0;
    const batter = bat.get(b.striker) ?? { runs: 0, balls: 0 };
    const bowler = bowl.get(b.bowler) ?? { runs: 0, wickets: 0 };
    bat.set(b.striker, batter);
    bowl.set(b.bowler, bowler);
    const faced = b.extraType === 'wide' ? 0 : 1;
    batter.runs += b.batRuns;
    batter.balls += faced;
    stand.runs += b.totalRuns;
    stand.balls += faced;
    bowler.runs += b.batRuns + (b.legal ? 0 : b.extraRuns);
    if (b.wicket && b.wicket.kind !== 'runout') bowler.wickets++;
    over += b.totalRuns;
    if (b.legal) legal++;
    dots = b.totalRuns || b.wicket ? 0 : dots + 1;
    const wait = sinceBoundary;
    sinceBoundary = b.batRuns >= 4 ? 0 : sinceBoundary + 1;

    const name = surname(b.striker);
    const left = oversPerInnings * 6 - legal;
    const need = b.score.target ? b.score.target - b.score.runs : 0;
    const score = `${b.score.runs} for ${b.score.wickets}`;
    const gone = b.wicket && (bat.get(b.wicket.batter) ?? { runs: 0, balls: 0 });
    // The first one that is true and has not been said lately is used: [kind, is it true, the words].
    const needs = `${capital(side(b.battingTeam))} need ${need} from ${some(left, 'ball')}.`;
    const options: [string, unknown, string][] = b.wicket ? [
      ['bowler', bowler.wickets >= 2 && bowler.wickets !== 5 && b.wicket.kind !== 'runout' && b.seq % 2, `That is ${bowler.wickets} wickets for ${surname(b.bowler)}, and ${side(b.battingTeam)} are ${score}.`],
      ['gone', true, gone!.runs ? `${surname(b.wicket.batter)} goes for ${gone!.runs}${gone!.balls ? ` off ${some(gone!.balls, 'ball')}` : ''}, and ${side(b.battingTeam)} are ${score}.` : `${surname(b.wicket.batter)} goes without scoring, and ${side(b.battingTeam)} are ${score}.`],
    ] : b.batRuns >= 4 ? [
      ['need', need > 0 && left > 0 && left <= 30, needs],
      ['wait', wait >= 12, `That is the first boundary for ${wait} balls.`],
      ['over', over >= 12, `${over} runs from this over already.`],
      ['need', need > 0 && left > 0, needs],
      ['batter', batter.runs > b.batRuns, `${name} moves on to ${batter.runs} from ${some(batter.balls, 'ball')}.`],
      ['score', true, `${capital(side(b.battingTeam))} are ${score}.`],
    ] : [
      ['dots', dots === 3 || dots === 5, `That is ${dots === 3 ? 'three' : 'five'} balls in a row without a run.`],
      ['need', need > 0 && left > 0 && (left <= 30 || b.overComplete), needs],
      ['stand', quiet >= 2 && stand.balls >= 12 && stand.runs >= 15, `These two have put on ${stand.runs} from ${stand.balls} balls.`],
      ['batter', quiet >= 2 && b.batRuns && batter.balls >= 5, `${name} has ${batter.runs} from ${batter.balls} balls.`],
      ['need', quiet >= 2 && need > 0 && left > 0, needs],
      ['bowler', quiet >= 2 && bowler.runs + bowler.wickets > 0 && bowler.wickets > 0, `${surname(b.bowler)} has ${some(bowler.wickets, 'wicket')} for ${some(bowler.runs, 'run')}.`],
      ['wait', quiet >= 2 && sinceBoundary >= 15, `No boundary for ${sinceBoundary} balls now.`],
    ];
    const again = left <= 30 ? 4 : 9; // how soon the same kind of sentence may come back
    const pick = b.matchComplete ? undefined
      : options.find(([kind, isTrue]) => isTrue && (b.wicket || i - (last.get(kind) ?? -99) >= again)) ?? (b.wicket ? options.at(-1) : undefined);
    if (pick) {
      said.set(b.seq, pick[2]);
      last.set(pick[0], i);
      quiet = 0;
    } else quiet++;
    if (b.wicket) stand = { runs: 0, balls: 0 };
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
