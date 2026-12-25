// The cricket rules. Everything here is pure: same input, same output, no database or clock.

import type { Play } from './play.js';

export type ExtraType = 'wide' | 'noball' | 'bye' | 'legbye';
export type WicketKind = 'bowled' | 'caught' | 'lbw' | 'stumped' | 'runout';

/** What happened on one delivery, before the score is worked out. */
export interface Delivery {
  batRuns: number;
  extraType: ExtraType | null;
  /** All extra runs, including the 1-run penalty for a wide or no-ball. */
  extraRuns: number;
  wicket: { kind: WicketKind; fielder: string | null } | null;
}

export interface Team {
  name: string;
  short: string;
  players: string[]; // batting order; the last five also bowl
}

export interface MatchState {
  round: number; // goes up by one each time the demo match restarts
  innings: 1 | 2;
  oversPerInnings: number;
  teams: [Team, Team]; // teams[0] bats first
  runs: number;
  wickets: number;
  legalBalls: number;
  ballsInOver: number; // deliveries so far in this over, legal or not
  target: number | null;
  striker: number; // index into the batting side's players
  nonStriker: number;
  nextBatter: number;
  freeHit: boolean;
  lastSeq: number;
}

export interface BallEvent {
  type: 'ball';
  matchId: string;
  seq: number;
  round: number;
  innings: 1 | 2;
  over: number; // 0-based: the ball shown as "4.3" has over 4
  ball: number; // legal balls bowled in this over so far, this one included
  legal: boolean;
  battingTeam: string;
  striker: string;
  nonStriker: string;
  bowler: string;
  batRuns: number;
  extraType: ExtraType | null;
  extraRuns: number;
  totalRuns: number;
  freeHit: boolean;
  wicket: { kind: WicketKind; batter: string; fielder: string | null } | null;
  score: Score;
  overComplete: boolean;
  inningsComplete: boolean;
  matchComplete: boolean;
  result: string | null;
  play?: Play; // how it was bowled and hit, for the words only. Older stored balls have none.
}

export interface Score {
  runs: number;
  wickets: number;
  overs: string;
  runRate: number;
  target: number | null;
}

export const formatOvers = (legalBalls: number) => `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;

/** Runs per six legal balls, to two decimals. Zero before the first legal ball. */
export const runRate = (runs: number, legalBalls: number) =>
  legalBalls === 0 ? 0 : Math.round((runs * 600) / legalBalls) / 100;

export const battingTeam = (s: MatchState) => s.teams[s.innings - 1]!;
export const bowlingTeam = (s: MatchState) => s.teams[s.innings === 1 ? 1 : 0]!;

/** The last five players take an over each in turn, so nobody bowls two in a row. */
export function currentBowler(s: MatchState): string {
  const bowlers = bowlingTeam(s).players.slice(-5);
  return bowlers[Math.floor(s.legalBalls / 6) % bowlers.length]!;
}

export const scoreOf = (s: MatchState): Score => ({
  runs: s.runs,
  wickets: s.wickets,
  overs: formatOvers(s.legalBalls),
  runRate: runRate(s.runs, s.legalBalls),
  target: s.target,
});

const freshInnings = {
  runs: 0, wickets: 0, legalBalls: 0, ballsInOver: 0,
  striker: 0, nonStriker: 1, nextBatter: 2, freeHit: false,
};

export const newMatch = (teams: [Team, Team], oversPerInnings: number, round = 1, lastSeq = 0): MatchState => ({
  ...freshInnings, round, innings: 1, oversPerInnings, teams, target: null, lastSeq,
});

/** Whether the batters have swapped ends by the time of the next ball. An odd run and the end of an over cancel out. */
export function changesEnds({ totalRuns, legal, overComplete }: Pick<BallEvent, 'totalRuns' | 'legal' | 'overComplete'>): boolean {
  // The penalty run for a wide or no-ball is not run by the batters, so it never changes strike.
  const runsRun = totalRuns - (legal ? 0 : 1);
  return (runsRun % 2 === 1) !== overComplete;
}

/** Apply one delivery. Returns the event to store and send, and the state for the next ball. */
export function applyBall(s: MatchState, matchId: string, d: Delivery): { event: BallEvent; next: MatchState } {
  const legal = d.extraType !== 'wide' && d.extraType !== 'noball';
  const totalRuns = d.batRuns + d.extraRuns;
  const batters = battingTeam(s).players;

  const n: MatchState = {
    ...s,
    lastSeq: s.lastSeq + 1,
    runs: s.runs + totalRuns,
    wickets: s.wickets + (d.wicket ? 1 : 0),
    legalBalls: s.legalBalls + (legal ? 1 : 0),
    ballsInOver: s.ballsInOver + 1,
    // A no-ball gives a free hit, and a wide on a free hit does not use it up.
    freeHit: d.extraType === 'noball' || (s.freeHit && d.extraType === 'wide'),
  };

  if (d.wicket) {
    n.striker = s.nextBatter;
    n.nextBatter = s.nextBatter + 1;
  }
  const overComplete = legal && n.legalBalls % 6 === 0;
  if (overComplete) n.ballsInOver = 0;
  if (changesEnds({ totalRuns, legal, overComplete })) [n.striker, n.nonStriker] = [n.nonStriker, n.striker];

  const chased = s.target !== null && n.runs >= s.target;
  const inningsComplete = n.wickets === 10 || n.legalBalls === s.oversPerInnings * 6 || chased;
  const matchComplete = inningsComplete && s.innings === 2;

  const event: BallEvent = {
    type: 'ball',
    matchId,
    seq: n.lastSeq,
    round: s.round,
    innings: s.innings,
    over: Math.floor(s.legalBalls / 6),
    ball: (s.legalBalls % 6) + (legal ? 1 : 0),
    legal,
    battingTeam: battingTeam(s).name,
    striker: batters[s.striker]!,
    nonStriker: batters[s.nonStriker]!,
    bowler: currentBowler(s),
    batRuns: d.batRuns,
    extraType: d.extraType,
    extraRuns: d.extraRuns,
    totalRuns,
    freeHit: s.freeHit,
    wicket: d.wicket && { ...d.wicket, batter: batters[s.striker]! },
    score: scoreOf(n),
    overComplete,
    inningsComplete,
    matchComplete,
    result: matchComplete ? describeResult(n) : null,
  };

  if (matchComplete) {
    // The side that batted second bats first next time.
    return { event, next: newMatch([s.teams[1], s.teams[0]], s.oversPerInnings, s.round + 1, n.lastSeq) };
  }
  if (inningsComplete) {
    return { event, next: { ...n, ...freshInnings, innings: 2, target: n.runs + 1 } };
  }
  return { event, next: n };
}

function describeResult(s: MatchState): string {
  const target = s.target!;
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
  if (s.runs >= target) return `${s.teams[1].name} won by ${plural(10 - s.wickets, 'wicket')}`;
  if (s.runs === target - 1) return 'Match tied';
  return `${s.teams[0].name} won by ${plural(target - 1 - s.runs, 'run')}`;
}

export interface BattingLine {
  name: string; runs: number; balls: number; fours: number; sixes: number;
  out: WicketKind | null; bowler: string | null; fielder: string | null; // the last two say how they got out
}
export interface BowlingLine { name: string; overs: string; runs: number; wickets: number }
export interface FallOfWicket { wicket: number; runs: number; overs: string; batter: string }
export interface Partnership { batters: [string, string]; runs: number; balls: number }
export interface Scorecard {
  batting: BattingLine[]; bowling: BowlingLine[]; extras: number; byType: Record<ExtraType, number>;
  fallOfWickets: FallOfWicket[]; partnerships: Partnership[];
}

/** Rebuild the full scorecard from the stored balls of one innings. */
export function buildScorecard(balls: BallEvent[]): Scorecard {
  const batting = new Map<string, BattingLine>();
  const bowling = new Map<string, BowlingLine & { legal: number }>();
  let extras = 0;
  const byType = { wide: 0, noball: 0, bye: 0, legbye: 0 };
  const fallOfWickets: FallOfWicket[] = [];
  const partnerships: Partnership[] = [];
  let stand: Partnership | null = null;

  const batter = (name: string) => {
    if (!batting.has(name)) batting.set(name, { name, runs: 0, balls: 0, fours: 0, sixes: 0, out: null, bowler: null, fielder: null });
    return batting.get(name)!;
  };

  for (const b of balls) {
    const striker = batter(b.striker);
    batter(b.nonStriker);
    striker.runs += b.batRuns;
    if (b.extraType !== 'wide') striker.balls++; // a no-ball counts as faced, a wide does not
    if (b.batRuns === 4) striker.fours++;
    if (b.batRuns === 6) striker.sixes++;
    extras += b.extraRuns;
    if (b.extraType) byType[b.extraType] += b.extraRuns;
    if (!stand) partnerships.push(stand = { batters: [b.striker, b.nonStriker], runs: 0, balls: 0 });
    stand.runs += b.totalRuns;
    if (b.extraType !== 'wide') stand.balls++;
    if (b.wicket) {
      const out = batter(b.wicket.batter);
      out.out = b.wicket.kind;
      out.bowler = b.wicket.kind === 'runout' ? null : b.bowler;
      out.fielder = b.wicket.fielder;
      fallOfWickets.push({ wicket: b.score.wickets, runs: b.score.runs, overs: b.score.overs, batter: b.wicket.batter });
      stand = null; // the next ball starts a new pair
    }

    if (!bowling.has(b.bowler)) bowling.set(b.bowler, { name: b.bowler, overs: '0.0', runs: 0, wickets: 0, legal: 0 });
    const bowler = bowling.get(b.bowler)!;
    if (b.legal) bowler.legal++;
    bowler.overs = formatOvers(bowler.legal);
    // Byes and leg-byes are not the bowler's fault, and neither is a run-out their wicket.
    bowler.runs += b.batRuns + (b.legal ? 0 : b.extraRuns);
    if (b.wicket && b.wicket.kind !== 'runout') bowler.wickets++;
  }

  return {
    batting: [...batting.values()],
    bowling: [...bowling.values()].map(({ legal: _legal, ...line }) => line),
    extras,
    byType,
    fallOfWickets,
    partnerships,
  };
}

export interface Over<B extends BallEvent = BallEvent> {
  over: number; bowler: string; runs: number; wickets: number;
  total: number; totalWickets: number; // the score when the over ended, or so far
  balls: B[];
}

/** Whole overs that cost the bowler nothing, each as its balls. Byes and leg-byes are not the bowler's. */
export function maidenOvers<B extends BallEvent>(balls: B[]): B[][] {
  const overs = new Map<string, B[]>();
  for (const b of balls) {
    const key = `${b.innings}.${b.over}`;
    overs.set(key, [...(overs.get(key) ?? []), b]);
  }
  return [...overs.values()].filter((over) => over.filter((b) => b.legal).length === 6 && over.every((b) => !b.batRuns && (b.legal || !b.extraRuns)));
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

/** One innings cut into overs, oldest first. */
export function oversOf<B extends BallEvent>(balls: B[]): Over<B>[] {
  const overs: Over<B>[] = [];
  for (const b of balls) {
    let over = overs.at(-1);
    if (!over || over.over !== b.over) overs.push(over = { over: b.over, bowler: b.bowler, runs: 0, wickets: 0, total: 0, totalWickets: 0, balls: [] });
    over.runs += b.totalRuns;
    if (b.wicket) over.wickets++;
    over.total = b.score.runs;
    over.totalWickets = b.score.wickets;
    over.balls.push(b);
  }
  return overs;
}

/**
 * The state just after the last of these balls, found by playing them again from the start. `balls` are
 * the first balls of the match `s` is in. A ball holds everything its delivery did, so nothing extra is stored.
 */
export function stateAfter(s: MatchState, balls: BallEvent[]): MatchState {
  const start = newMatch(s.teams, s.oversPerInnings, s.round, (balls[0]?.seq ?? 1) - 1);
  return balls.reduce((at, ball) => applyBall(at, ball.matchId, ball).next, start);
}
