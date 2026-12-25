// Answers about one dismissal, pair, over or milestone. Each comes with the balls it was worked out
// from, so a fan can check it. As everywhere in Ask, code works out every number.
import type { Dismissal, Meaning, Measure } from './ask.js';
import { describePlay } from './commentary.js';
import { buildScorecard, formatOvers, type BallEvent } from './scoring.js';
import { TEAMS } from './teams.js';
import { count, listed } from './words.js';

export interface Detail { answer: string; balls: BallEvent[] }

const ballName = (b: BallEvent) => `${b.over}.${b.ball}`;
const runsIn = (balls: BallEvent[]) => balls.reduce((n, b) => n + b.totalRuns, 0);
const offBat = (balls: BallEvent[]) => balls.reduce((n, b) => n + b.batRuns, 0);
const isBoundary = (b: BallEvent) => b.batRuns === 4 || b.batRuns === 6;

/** The names with the highest value, and that value. */
function leaders(balls: BallEvent[], value: (own: BallEvent[]) => number) {
  const scores = [...new Set(balls.map((b) => b.striker))].map((name) => ({ name, n: value(balls.filter((b) => b.striker === name)) }));
  const top = Math.max(0, ...scores.map((s) => s.n));
  return { top, names: scores.filter((s) => s.n === top).map((s) => s.name) };
}

function howOut(name: string, balls: BallEvent[]): Detail {
  const out = balls.find((b) => b.wicket?.batter === name);
  if (!out) {
    const batted = balls.filter((b) => b.striker === name || b.nonStriker === name);
    if (!batted.length) return { answer: `${name} has not batted in this match yet.`, balls: [] };
    const own = balls.filter((b) => b.striker === name);
    return { answer: `${name} is not out, on ${count(offBat(own), 'run')}.`, balls: own };
  }
  const { kind, fielder } = out.wicket!;
  const how = {
    bowled: `was bowled by ${out.bowler}`, lbw: `was out lbw to ${out.bowler}`, caught: `was caught by ${fielder} off ${out.bowler}`,
    stumped: `was stumped by ${fielder} off ${out.bowler}`, runout: `was run out by ${fielder}`,
  }[kind];
  const runs = offBat(balls.filter((b) => b.striker === name));
  return { answer: `${name} ${how} at ball ${ballName(out)} of the ${out.battingTeam} innings, for ${count(runs, 'run')}.`, balls: [out] };
}

function mostBoundaries(balls: BallEvent[]): Detail {
  const { top, names } = leaders(balls, (own) => own.filter(isBoundary).length);
  if (!top) return { answer: 'No boundary has been hit yet.', balls: [] };
  const theirs = balls.filter((b) => names.includes(b.striker) && isBoundary(b));
  if (names.length > 1) return { answer: `${listed(names)} have hit the most boundaries, ${top} each.`, balls: theirs };
  const fours = theirs.filter((b) => b.batRuns === 4).length;
  return { answer: `${names[0]} has hit the most boundaries: ${top} (${count(fours, 'four')}, ${count(top - fours, 'six')}).`, balls: theirs };
}

/** How long ago a ball was. */
function since(b: BallEvent, balls: BallEvent[]): string {
  const after = balls.slice(balls.indexOf(b) + 1).filter((x) => x.legal).length;
  return after ? `${count(after, 'legal ball')} ${after === 1 ? 'has' : 'have'} been bowled since.` : 'No legal ball has been bowled since.';
}

function lastBoundary(balls: BallEvent[], runs: 4 | 6 | undefined, first = false): Detail {
  const word = runs === 4 ? 'four' : runs === 6 ? 'six' : 'boundary';
  const hits = balls.filter((x) => (runs ? x.batRuns === runs : isBoundary(x)));
  const b = hits.at(first ? 0 : -1);
  if (!b) return { answer: `No ${word} has been hit yet.`, balls: [] };
  const what = word === 'boundary' ? `a ${b.batRuns === 4 ? 'four' : 'six'}, ` : '';
  return { answer: `The ${first ? 'first' : 'last'} ${word} was ${what}hit by ${b.striker} off ${b.bowler} at ball ${ballName(b)} of the ${b.battingTeam} innings${b.play ? `: ${describePlay(b)}` : ''}.${first ? '' : ` ${since(b, balls)}`}`, balls: [b] };
}

function overWithMostWickets(balls: BallEvent[]): Detail {
  const overs = Object.values(Object.groupBy(balls, (b) => `${b.innings}.${b.over}`)) as BallEvent[][];
  const wickets = (over: BallEvent[]) => over.filter((b) => b.wicket).length;
  const top = Math.max(0, ...overs.map(wickets));
  if (!top) return { answer: 'No wicket has fallen yet.', balls: [] };
  const [first, ...rest] = overs.filter((o) => wickets(o) === top);
  const { over, battingTeam, bowler } = first![0]!;
  const others = rest.length ? ` ${count(rest.length, 'other over')} had as many.` : '';
  return { answer: `Over ${over + 1} of the ${battingTeam} innings had the most wickets: ${top}, with ${bowler} bowling.${others}`, balls: first! };
}

/** The pair that made the most runs together, or the one that faced the most balls. */
function highestPartnership(balls: BallEvent[], by: 'runs' | 'balls'): Detail {
  const stands = [1, 2].flatMap((innings) => {
    const own = balls.filter((b) => b.innings === innings);
    let from = 0;
    // The scorecard lists the pairs in the same order as the wickets cut the balls.
    return buildScorecard(own).partnerships.map((pair) => {
      const wicket = own.findIndex((b, i) => i >= from && b.wicket);
      const part = own.slice(from, wicket < 0 ? own.length : wicket + 1);
      from += part.length;
      return { ...pair, part };
    });
  });
  if (!stands.length) return { answer: 'No ball has been bowled yet.', balls: [] };
  const best = stands.reduce((a, b) => (b[by] > a[by] ? b : a));
  const others = stands.filter((s) => s[by] === best[by]).length - 1;
  return {
    answer: `The ${by === 'balls' ? 'longest' : 'highest'} partnership is ${count(best.runs, 'run')} from ${count(best.balls, 'ball')}, by ${best.batters.join(' and ')} for ${best.part[0]!.battingTeam}.${others ? ` ${count(others, 'other pair')} matched it.` : ''}`,
    balls: best.part,
  };
}

function milestone(balls: BallEvent[], mark: number): Detail {
  const { top, names } = leaders(balls, offBat);
  const reached = [...new Set(balls.map((b) => b.striker))]
    .map((name) => ({ name, runs: offBat(balls.filter((b) => b.striker === name)) }))
    .filter((s) => s.runs >= mark);
  if (reached.length) {
    return {
      answer: `Yes: ${listed(reached.map((s) => `${s.name} (${s.runs})`))} ${reached.length > 1 ? 'have' : 'has'} reached ${mark}.`,
      balls: balls.filter((b) => reached.some((s) => s.name === b.striker)),
    };
  }
  if (!names.length) return { answer: `Nobody has reached ${mark} yet.`, balls: [] };
  return { answer: `Nobody has reached ${mark} yet. The highest score is ${top}, by ${listed(names)}.`, balls: balls.filter((b) => names.includes(b.striker)) };
}

/** Two players side by side, on one figure or on all of them. */
function versus(one: string, other: string, measure: Measure | undefined, balls: BallEvent[]): Detail {
  const both = balls.filter((b) => [b.striker, b.bowler].some((name) => name === one || name === other));
  const card = buildScorecard(balls);
  const batted = (name: string) => card.batting.find((b) => b.name === name);
  const bowled = (name: string) => card.bowling.find((b) => b.name === name);
  if (!measure) {
    const all = (name: string) => {
      const [bat, bowl] = [batted(name), bowled(name)];
      const has = [bat && `${count(bat.runs, 'run')} off ${count(bat.balls, 'ball')}`, bowl && `${count(bowl.wickets, 'wicket')} for ${count(bowl.runs, 'run')} in ${bowl.overs} overs`].filter(Boolean);
      return has.length ? `${name} has ${has.join(', and ')}.` : `${name} has not batted or bowled yet.`;
    };
    // A batter and a bowler who have met: also what happened between them.
    const met = ([[one, other], [other, one]] as const).filter(([batter, bowler]) => balls.some((b) => b.striker === batter && b.bowler === bowler));
    return { answer: [all(one), all(other), ...met.map(([batter, bowler]) => matchup(batter, bowler, balls).answer)].join(' '), balls: both };
  }
  const isBowling = measure === 'wickets' || measure === 'economy';
  /** The words for a figure, and the figure as a number where a bigger one is better. */
  const figure = (name: string): [string, number] | null => {
    if (isBowling) {
      const bowl = bowled(name);
      const legal = balls.filter((b) => b.bowler === name && b.legal).length;
      if (!bowl || !legal) return null;
      const economy = (bowl.runs * 6) / legal;
      return measure === 'wickets' ? [`${count(bowl.wickets, 'wicket')} for ${count(bowl.runs, 'run')}`, bowl.wickets] : [`an economy of ${economy.toFixed(2)}`, -economy];
    }
    const bat = batted(name);
    if (!bat || (measure === 'strike rate' && !bat.balls)) return null;
    if (measure === 'runs') return [`${count(bat.runs, 'run')} off ${count(bat.balls, 'ball')}`, bat.runs];
    if (measure === 'balls') return [`faced ${count(bat.balls, 'ball')}`, bat.balls];
    if (measure === 'strike rate') return [`a strike rate of ${((bat.runs * 100) / bat.balls).toFixed(2)}`, (bat.runs * 100) / bat.balls];
    return [count(bat[measure], measure === 'sixes' ? 'six' : 'four'), bat[measure]];
  };
  const [a, b] = [figure(one), figure(other)];
  const say = (name: string, has: [string, number] | null) => (has ? `${name} has ${has[0]}` : `${name} has not ${isBowling ? 'bowled' : 'batted'} yet`);
  const lead = !a || !b ? '' : a[1] === b[1] ? ' They are level.' : ` ${a[1] > b[1] ? one : other} is ahead.`;
  return { answer: `${say(one, a)}, and ${say(other, b)}.${lead}`, balls: both };
}

function matchup(batter: string, bowler: string, balls: BallEvent[]): Detail {
  const faced = balls.filter((b) => b.striker === batter && b.bowler === bowler);
  if (!faced.length) return { answer: `${bowler} has not bowled to ${batter} in this match.`, balls: [] };
  const hit = (n: number) => faced.filter((b) => b.batRuns === n).length;
  const out = faced.some((b) => b.wicket?.batter === batter && b.wicket.kind !== 'runout') ? ', and was out to them' : '';
  const legal = faced.filter((b) => b.extraType !== 'wide').length;
  return { answer: `${batter} has scored ${count(offBat(faced), 'run')} off ${count(legal, 'ball')} from ${bowler} (${count(hit(4), 'four')}, ${count(hit(6), 'six')})${out}.`, balls: faced };
}

function fallOfWickets(innings: BallEvent[]): Detail {
  const out = innings.filter((b) => b.wicket);
  if (!out.length) return { answer: 'No wicket has fallen in this innings yet.', balls: [] };
  const falls = out.map((b) => `${b.score.runs}/${b.score.wickets} ${b.wicket!.batter} (ball ${ballName(b)})`);
  return { answer: `${out[0]!.battingTeam} have lost ${count(out.length, 'wicket')}: ${falls.join(', ')}.`, balls: out };
}

/** The name or names with the most of these balls, such as a fielder's catches. */
function most(balls: BallEvent[], who: (b: BallEvent) => string, what: string, none: string): Detail {
  const names = [...new Set(balls.map(who))];
  if (!names.length) return { answer: none, balls: [] };
  const has = (name: string) => balls.filter((b) => who(b) === name);
  const top = Math.max(...names.map((name) => has(name).length));
  const best = names.filter((name) => has(name).length === top);
  const answer = best.length > 1 ? `${listed(best)} have the most ${what}, ${top} each.` : `${best[0]} has the most ${what}: ${top}.`;
  return { answer, balls: best.flatMap(has) };
}

function ducks(balls: BallEvent[]): Detail {
  const out = balls.filter((b) => b.wicket && !offBat(balls.filter((x) => x.striker === b.wicket!.batter)));
  if (!out.length) return { answer: 'Nobody has been out for a duck yet.', balls: [] };
  const names = out.map((b) => `${b.wicket!.batter} (${b.battingTeam})`);
  return { answer: `${count(out.length, 'batter')} ${out.length === 1 ? 'has' : 'have'} been out for a duck: ${names.join(', ')}.`, balls: out };
}

/** How the last wicket fell. When the question was who caught it, it says if nobody did. */
function lastOut(balls: BallEvent[]): Detail {
  const out = balls.findLast((b) => b.wicket);
  if (!out) return { answer: 'No wicket has fallen yet.', balls: [] };
  const found = howOut(out.wicket!.batter, balls);
  return out.wicket!.kind === 'caught' ? found : { ...found, answer: `The last wicket was not a catch. ${found.answer}` };
}

function sinceWicket(balls: BallEvent[]): Detail {
  const out = balls.findLast((b) => b.wicket);
  if (!out) return { answer: 'No wicket has fallen yet.', balls: [] };
  return { answer: `${since(out, balls)} ${howOut(out.wicket!.batter, balls).answer}`, balls: [out] };
}

function firstBall(balls: BallEvent[], of: string): Detail {
  const [b] = balls;
  if (!b) return { answer: `No ball of the ${of} has been bowled yet.`, balls: [] };
  const what = b.wicket ? `${b.wicket.batter} was out` : `${count(b.totalRuns, 'run')} came from it`;
  return { answer: `The first ball of the ${of} was ${ballName(b)}, ${b.bowler} to ${b.striker}: ${what}.`, balls: [b] };
}

function lastCatch(balls: BallEvent[]): Detail {
  const out = balls.findLast((b) => b.wicket?.kind === 'caught');
  return out ? howOut(out.wicket!.batter, balls) : { answer: 'Nobody has taken a catch yet.', balls: [] };
}

const FIELDED = { caught: 'taken catch', stumped: 'made stumping', runout: 'made run-out' } as const;
/** What a fielder has done in one way, and to whom. */
function fielded(name: string, how: keyof typeof FIELDED, balls: BallEvent[]): Detail {
  const out = balls.filter((b) => b.wicket?.kind === how && b.wicket.fielder === name);
  const [did, what] = FIELDED[how].split(' ') as [string, string];
  const who = out.length ? `: ${listed(out.map((b) => b.wicket!.batter))}` : '';
  return { answer: `${name} has ${did} ${count(out.length, what).replace(/^0/, 'no')} in the match so far${who}.`, balls: out };
}

/** The two who began each innings with the bat, or the bowlers of its first over. */
function openers(balls: BallEvent[], bowling: boolean): Detail {
  const firsts = [1, 2].flatMap((innings) => balls.find((b) => b.innings === innings) ?? []);
  const other = (b: BallEvent) => TEAMS.find((t) => t.name !== b.battingTeam)!.name;
  const each = firsts.map((b) => (bowling ? `${b.bowler} opened the bowling for ${other(b)}` : `${b.striker} and ${b.nonStriker} opened the batting for ${b.battingTeam}, and ${b.striker} faced the first ball`));
  return { answer: each.length ? `${each.join('. ')}.` : 'No ball has been bowled yet.', balls: firsts };
}

/** The first pair of each innings, from its first ball to its first wicket. */
function openingStand(balls: BallEvent[]): Detail {
  const stands = [1, 2].flatMap((innings) => {
    const own = balls.filter((b) => b.innings === innings);
    const pair = buildScorecard(own).partnerships[0];
    const end = own.findIndex((b) => b.wicket);
    return pair ? [{ pair, part: end < 0 ? own : own.slice(0, end + 1) }] : [];
  });
  const each = stands.map(({ pair, part }) => `The opening pair of ${part[0]!.battingTeam}, ${pair.batters.join(' and ')}, added ${count(pair.runs, 'run')} from ${count(pair.balls, 'ball')}.`);
  return { answer: each.join(' ') || 'No ball has been bowled yet.', balls: stands.flatMap((s) => s.part) };
}

/** Whoever has the most of something counted in balls: balls faced, or overs bowled. */
function mostBalls(balls: BallEvent[], who: 'striker' | 'bowler', what: string, show: (n: number) => string): Detail {
  const names = [...new Set(balls.map((b) => b[who]))];
  const has = (name: string) => balls.filter((b) => b[who] === name);
  const top = Math.max(0, ...names.map((name) => has(name).length));
  const best = names.filter((name) => has(name).length === top);
  const answer = best.length > 1 ? `${listed(best)} have ${what}, ${show(top)} each.` : `${best[0]} has ${what}: ${show(top)}.`;
  return top ? { answer, balls: best.flatMap(has) } : { answer: 'No ball has been bowled yet.', balls: [] };
}

function ballsBowled(innings: BallEvent[]): Detail {
  const legal = innings.filter((b) => b.legal);
  const extra = innings.length - legal.length;
  if (!innings.length) return { answer: 'No ball has been bowled yet.', balls: [] };
  return {
    answer: `${count(legal.length, 'legal ball')} ${legal.length === 1 ? 'has' : 'have'} been bowled in the ${innings[0]!.battingTeam} innings (${formatOvers(legal.length)} overs)${extra ? `, and ${count(extra, extra === 1 ? 'wide or no-ball' : 'wides or no-ball')} besides` : ''}.`,
    balls: legal,
  };
}

/** What a bowler's own latest overs cost. The last over he bowled is rarely the last over of the innings. */
function ownOvers(name: string, wanted: number, balls: BallEvent[]): Detail {
  const all = Object.values(Object.groupBy(balls.filter((b) => b.bowler === name), (b) => `${b.innings}.${b.over}`)) as BallEvent[][];
  if (!all.length) return { answer: `${name} has not bowled in this match yet.`, balls: [] };
  if (all.length < wanted) return { answer: `${name} has bowled in only ${count(all.length, 'over')} so far.`, balls: all.flat() };
  const overs = all.slice(-wanted);
  const own = overs.flat();
  const last = own.at(-1)!;
  const isDone = last.overComplete || last.inningsComplete;
  const cost = own.reduce((n, b) => n + b.batRuns + (b.legal ? 0 : b.extraRuns), 0);
  const wickets = own.filter((b) => b.wicket && b.wicket.kind !== 'runout').length;
  const numbers = listed(overs.map((o) => String(o[0]!.over + 1)));
  const which = wanted === 1 ? `last over, over ${numbers} of the ${last.battingTeam} innings,` : `last ${wanted} overs, ${numbers} of the ${last.battingTeam} innings,`;
  return { answer: `${name}'s ${which} ${isDone ? `cost ${count(cost, 'run')}` : `${wanted === 1 ? 'has' : 'have'} cost ${count(cost, 'run')} so far`} and brought ${count(wickets, 'wicket')}.`, balls: own };
}

/** How far a batter is from fifty or a hundred. */
function toMilestone(name: string, mark: 50 | 100, balls: BallEvent[]): Detail {
  const own = balls.filter((b) => b.striker === name);
  if (!balls.some((b) => b.striker === name || b.nonStriker === name)) return { answer: `${name} has not batted in this match yet.`, balls: [] };
  const runs = offBat(own);
  const word = mark === 50 ? 'fifty' : 'a hundred';
  const isOut = balls.some((b) => b.wicket?.batter === name);
  if (runs >= mark) return { answer: `${name} has reached ${word} already, with ${count(runs, 'run')}${isOut ? ', and is out' : ''}.`, balls: own };
  return { answer: isOut ? `${name} was out for ${runs}, ${mark - runs} short of ${word}.` : `${name} has ${count(runs, 'run')} and needs ${mark - runs} more for ${word}.`, balls: own };
}

/** The whole over that cost the least. */
function cheapestOver(balls: BallEvent[]): Detail {
  const overs = (Object.values(Object.groupBy(balls, (b) => `${b.innings}.${b.over}`)) as BallEvent[][]).filter((over) => over.at(-1)!.overComplete);
  if (!overs.length) return { answer: 'No whole over has been bowled yet.', balls: [] };
  const least = Math.min(...overs.map(runsIn));
  const [first, ...rest] = overs.filter((over) => runsIn(over) === least);
  const { over, battingTeam, bowler } = first![0]!;
  return { answer: `The cheapest over so far was over ${over + 1} of the ${battingTeam} innings: ${count(least, 'run')} off ${bowler}.${rest.length ? ` ${count(rest.length, 'other over')} cost as little.` : ''}`, balls: first! };
}

const HAS_BEEN: Record<Dismissal, string> = { bowled: 'bowled', lbw: 'out lbw', caught: 'caught', stumped: 'stumped', runout: 'run out' };
/** Everyone out in one way, with the fielder who did it, or the bowler when no fielder had a part. */
function dismissedBy(kind: Dismissal, balls: BallEvent[]): Detail {
  const out = balls.filter((b) => b.wicket?.kind === kind);
  if (!out.length) return { answer: `Nobody has been ${HAS_BEEN[kind]} yet.`, balls: [] };
  const each = out.map((b) => `${b.wicket!.batter} (by ${b.wicket!.fielder ?? b.bowler})`);
  return { answer: `${count(out.length, 'batter')} ${out.length === 1 ? 'has' : 'have'} been ${HAS_BEEN[kind]}: ${listed(each)}.`, balls: out };
}

/** Everyone a bowler has got out. */
function victims(name: string, balls: BallEvent[]): Detail {
  if (!balls.some((b) => b.bowler === name)) return { answer: `${name} has not bowled in this match yet.`, balls: [] };
  const out = balls.filter((b) => b.bowler === name && b.wicket && b.wicket.kind !== 'runout');
  if (!out.length) return { answer: `${name} has not taken a wicket yet.`, balls: [] };
  const each = out.map((b) => `${b.wicket!.batter} (${b.wicket!.kind}${b.wicket!.fielder ? ` by ${b.wicket!.fielder}` : ''})`);
  return { answer: `${name} has taken ${count(out.length, 'wicket')}: ${listed(each)}.`, balls: out };
}

/** What the singles, the fours or the sixes were worth. */
function runsFrom(hit: 1 | 2 | 3 | 4 | 6, name: string | null, balls: BallEvent[]): Detail {
  const hits = balls.filter((b) => b.batRuns === hit && (!name || b.striker === name));
  const word = { 1: 'single', 2: 'two', 3: 'three', 4: 'four', 6: 'six' }[hit];
  const worth = hits.length ? `, worth ${count(hit * hits.length, 'run')}` : '';
  if (name) return { answer: `${name} has hit ${count(hits.length, word)} in the match so far${worth}.`, balls: hits };
  return { answer: `There ${hits.length === 1 ? 'has' : 'have'} been ${count(hits.length, word)} in the match so far${worth}.`, balls: hits };
}

/** The best few batters by runs, or bowlers by wickets and then by fewest runs. */
function topOf(what: 'batters' | 'bowlers', wanted: number, balls: BallEvent[], where: string): Detail {
  const { batting, bowling } = buildScorecard(balls);
  const best = what === 'batters'
    ? batting.toSorted((a, b) => b.runs - a.runs).slice(0, wanted).map((b) => ({ name: b.name, line: `${b.name} ${b.runs} off ${b.balls}` }))
    : bowling.toSorted((a, b) => b.wickets - a.wickets || a.runs - b.runs).slice(0, wanted).map((b) => ({ name: b.name, line: `${b.name} ${b.wickets} for ${b.runs}` }));
  if (!best.length) return { answer: 'No ball has been bowled yet.', balls: [] };
  const names = best.map((b) => b.name);
  return { answer: `The top ${best.length} ${what} ${where}: ${listed(best.map((b) => b.line))}.`, balls: balls.filter((b) => names.includes(what === 'batters' ? b.striker : b.bowler)) };
}

/** The answer to one of the questions above, or null if the question is of another kind. */
export function detail(meaning: Meaning, balls: BallEvent[], player: string | null, bowled: BallEvent[], lastResult?: string | null): Detail | null {
  // "First innings" and a team's name both narrow the balls to one side's batting.
  const own = meaning.team ? balls.filter((b) => b.battingTeam === meaning.team) : balls;
  const latest = meaning.team ? own : balls.filter((b) => b.innings === balls.at(-1)?.innings);
  switch (meaning.intent) {
    case 'last_out': return lastOut(own);
    case 'last_catch': return lastCatch(own);
    case 'most_singles': return most(own.filter((b) => b.batRuns === 1), (b) => b.striker, 'singles', 'No single has been hit yet.');
    case 'catches': return player ? fielded(player, meaning.how === 'stumped' || meaning.how === 'runout' ? meaning.how : 'caught', balls) : null;
    case 'since_wicket': return sinceWicket(own);
    case 'first_ball': return firstBall(own, meaning.team ? `${meaning.team} innings` : 'match');
    case 'openers': return openers(meaning.fielding ? bowled : own, meaning.fielding ?? false);
    case 'opening_stand': return openingStand(own);
    case 'most_faced': return mostBalls(own.filter((b) => b.extraType !== 'wide'), 'striker', 'faced the most balls', (n) => String(n));
    case 'most_overs': return mostBalls(bowled.filter((b) => b.legal), 'bowler', 'bowled the most overs', formatOvers);
    case 'balls_bowled': return ballsBowled(latest);
    case 'how_out': return player ? howOut(player, balls) : null;
    case 'own_overs': return player ? ownOvers(player, meaning.over ?? 1, balls) : null;
    case 'to_milestone': return player ? toMilestone(player, meaning.mark ?? 50, balls) : null;
    case 'cheapest_over': return cheapestOver(own);
    case 'dismissals': return meaning.how ? dismissedBy(meaning.how, own) : null;
    case 'runs_from': return meaning.hit ? runsFrom(meaning.hit, player, own) : null;
    case 'top_batters': return topOf('batters', meaning.over ?? 3, own, meaning.team ? `for ${meaning.team}` : 'so far');
    case 'top_bowlers': return topOf('bowlers', meaning.over ?? 3, bowled, !meaning.team ? 'so far' : meaning.byInnings ? `in the ${meaning.team} innings` : `for ${meaning.team}`);
    case 'victims': return player ? victims(player, balls) : null;
    case 'versus': return player && meaning.bowler ? versus(player, meaning.bowler, meaning.measure, balls) : null;
    case 'matchup': return player && meaning.bowler ? matchup(player, meaning.bowler, own) : null;
    case 'most_boundaries': return mostBoundaries(own);
    case 'last_boundary': return lastBoundary(own, meaning.runs, meaning.first);
    case 'over_wickets': return overWithMostWickets(own);
    case 'highest_partnership': return highestPartnership(own, meaning.measure === 'balls' ? 'balls' : 'runs');
    case 'milestone': return milestone(own, meaning.mark ?? 50);
    case 'fall_of_wickets': return fallOfWickets(latest);
    case 'ducks': return ducks(own);
    case 'most_dots': return most(bowled.filter((b) => b.legal && b.batRuns === 0), (b) => b.bowler, 'dot balls', 'No dot ball has been bowled yet.');
    case 'most_catches':
      return most(bowled.filter((b) => b.wicket?.kind === 'caught'), (b) => b.wicket!.fielder!, 'catches', 'Nobody has taken a catch yet.');
    case 'last_result': return { answer: lastResult ? `The last match: ${lastResult}.` : 'There is no earlier match on record yet.', balls: [] };
    default: return null;
  }
}
