import { describe, expect, it } from 'vitest';
import { applyBall, buildScorecard, currentBowler, milestones, newMatch, oversOf, runRate, stateAfter, type BallEvent, type Delivery, type MatchState } from '../src/scoring.js';
import { TEAMS } from '../src/teams.js';

const d = (over: Partial<Delivery> = {}): Delivery => ({ batRuns: 0, extraType: null, extraRuns: 0, wicket: null, ...over });
const wide = d({ extraType: 'wide', extraRuns: 1 });
const noball = d({ extraType: 'noball', extraRuns: 1 });
const out = d({ wicket: { kind: 'bowled', fielder: null } });

function play(deliveries: Delivery[], start: MatchState = newMatch(TEAMS, 20)) {
  let state = start;
  const events: BallEvent[] = [];
  for (const delivery of deliveries) {
    const r = applyBall(state, 'demo', delivery);
    events.push(r.event);
    state = r.next;
  }
  return { state, events, last: events.at(-1)! };
}
const times = (n: number, x: Delivery) => Array.from({ length: n }, () => x);

describe('milestones', () => {
  it("calls out a fifty, a pair's fifty and every fifty for the team, each once", () => {
    const { events } = play([wide, ...times(8, d({ batRuns: 6 })), d({ batRuns: 4 }), d({ batRuns: 2 })]); // 1, then 48, and the end of an over between
    const { striker, nonStriker, battingTeam } = events[0]!;
    // The team's line is left out when the opening pair has made every run. Six sixes for one batter, then the other bats over 2: only the pair passes 50, and with it the team.
    expect([...milestones(events).values()]).toEqual([`50 partnership between ${nonStriker} and ${striker}.`]);
    const one = play([...times(17, d({ batRuns: 6 })), out, ...times(9, d({ batRuns: 6 }))]).events; // 102, a wicket, and 156
    const said = [...milestones(one).values()].join(' ');
    expect(said).toContain(`50 up for ${striker}, off 9 balls.`);
    expect(said).toContain(`150 up for ${battingTeam}.`);
    expect(said.match(new RegExp(`50 up for ${striker}`, 'g'))).toHaveLength(1);
  });
  it('counts five wickets for a bowler, never a run-out, and starts again in the next match', () => {
    const over = [out, out, out, out, d({ wicket: { kind: 'runout', fielder: TEAMS[1].players[3]! } }), out];
    const { events } = play(over);
    expect([...milestones(events).values()]).toEqual([`5 wickets for ${events[0]!.bowler}.`]);
    expect(milestones(events.slice(0, 5)).size).toBe(0);
    expect(milestones([]).size).toBe(0);
  });
});

describe('overs and run rate', () => {
  it('counts legal balls only', () => {
    const { last, state } = play([d(), wide, noball, d()]);
    expect(last.score.overs).toBe('0.2');
    expect(last.score.runs).toBe(2);
    expect(state.ballsInOver).toBe(4);
  });
  it('finishes the over on the sixth legal ball, even after a wide', () => {
    const { events } = play([wide, ...times(6, d())]);
    expect(events.map((e) => e.overComplete)).toEqual([false, false, false, false, false, false, true]);
    expect(events.at(-1)!.score.overs).toBe('1.0');
    expect(events.every((e) => e.over === 0)).toBe(true);
  });
  it('has a run rate of 0 before a legal ball, then runs per over', () => {
    expect(play([wide]).last.score.runRate).toBe(0);
    expect(runRate(45, 27)).toBe(10);
    expect(runRate(10, 7)).toBe(8.57);
  });
});

describe('strike', () => {
  const [a, b, c] = TEAMS[0].players;
  const strikerAfter = (...ds: Delivery[]) => play([...ds, d()]).last.striker;
  it('changes on odd runs, not even ones', () => {
    expect(strikerAfter(d({ batRuns: 1 }))).toBe(b);
    expect(strikerAfter(d({ batRuns: 2 }))).toBe(a);
  });
  it('ignores the penalty run for a wide or no-ball', () => {
    expect(strikerAfter(wide)).toBe(a);
    expect(strikerAfter(noball)).toBe(a);
    expect(strikerAfter({ ...noball, batRuns: 1 })).toBe(b);
  });
  it('changes on a bye', () => expect(strikerAfter(d({ extraType: 'bye', extraRuns: 1 }))).toBe(b));
  it('changes at the end of an over', () => {
    expect(strikerAfter(...times(6, d()))).toBe(b);
    expect(strikerAfter(...times(5, d()), d({ batRuns: 1 }))).toBe(a);
  });
  it('gives the strike to the new batter', () => expect(strikerAfter(out)).toBe(c));
});

describe('free hit', () => {
  it('follows a no-ball, survives a wide, and ends after a legal ball', () => {
    const { events } = play([noball, wide, d(), d()]);
    expect(events.map((e) => e.freeHit)).toEqual([false, true, true, false]);
  });
});

describe('innings and match', () => {
  const twoOvers = newMatch(TEAMS, 1);
  it('ends the innings when the overs run out and sets the target one above', () => {
    const { last, state } = play(times(6, d({ batRuns: 2 })), twoOvers);
    expect(last.inningsComplete).toBe(true);
    expect(last.matchComplete).toBe(false);
    expect(state).toMatchObject({ innings: 2, target: 13, runs: 0, wickets: 0, legalBalls: 0 });
  });
  it('ends the innings at ten wickets', () => {
    const { last, events } = play(times(10, out));
    expect(last.score.wickets).toBe(10);
    expect(events.filter((e) => e.inningsComplete)).toHaveLength(1);
  });
  it('ends the match the moment the target is passed', () => {
    const { last, state } = play([...times(6, d({ batRuns: 1 })), d({ batRuns: 6 }), d({ batRuns: 4 })], twoOvers);
    expect(last).toMatchObject({ matchComplete: true, result: 'Hyderabad Hawks won by 10 wickets' });
    expect(state).toMatchObject({ round: 2, innings: 1, runs: 0, target: null, lastSeq: 8 });
  });
  it('ends the match on a winning wide', () => {
    expect(play([...times(6, d()), wide], twoOvers).last.matchComplete).toBe(true);
  });
  it('reports a tie and a win by runs', () => {
    expect(play(times(12, d({ batRuns: 1 })), twoOvers).last.result).toBe('Match tied');
    expect(play([...times(6, d({ batRuns: 1 })), ...times(5, d({ batRuns: 1 })), d()], twoOvers).last.result)
      .toBe('Mumbai Monsoons won by 1 run');
  });
  it('never resets seq when the match restarts', () => {
    const { events } = play(times(30, d({ batRuns: 1 })), twoOvers);
    expect(events.map((e) => e.seq)).toEqual(Array.from({ length: 30 }, (_, i) => i + 1));
  });
  it('never gives a bowler two overs in a row', () => {
    const state = newMatch(TEAMS, 20);
    const bowlers = Array.from({ length: 20 }, (_, o) => currentBowler({ ...state, legalBalls: o * 6 }));
    bowlers.slice(1).forEach((b, i) => expect(b).not.toBe(bowlers[i]));
  });
});

describe('scorecard', () => {
  it('credits runs, extras and wickets to the right people', () => {
    const legbye = d({ extraType: 'legbye', extraRuns: 1 });
    const runout = d({ wicket: { kind: 'runout', fielder: 'X' } });
    const { events } = play([d({ batRuns: 4 }), { ...noball, batRuns: 6 }, wide, legbye, out, runout]);
    const card = buildScorecard(events);
    const [a, b, c] = TEAMS[0].players;
    expect(card.batting.find((x) => x.name === a)).toMatchObject({ runs: 10, balls: 3, fours: 1, sixes: 1, out: null });
    expect(card.batting.find((x) => x.name === b)).toMatchObject({ runs: 0, balls: 1, out: 'bowled' });
    expect(card.batting.find((x) => x.name === c)).toMatchObject({ balls: 1, out: 'runout' });
    expect(card.extras).toBe(3);
    // 4 + (6 + 1) + 1, without the leg-bye. The run-out is not the bowler's.
    expect(card.bowling).toEqual([{ name: events[0]!.bowler, overs: '0.4', runs: 12, wickets: 1 }]);
  });
});

it('adds dismissals, extras, fall of wickets, partnerships and an over-by-over list', () => {
  let state = newMatch(TEAMS, 20);
  const balls: BallEvent[] = [];
  const bowled = (d: Partial<Delivery>) => {
    const { event, next } = applyBall(state, 'demo', { batRuns: 0, extraType: null, extraRuns: 0, wicket: null, ...d });
    balls.push(event);
    state = next;
  };
  bowled({ batRuns: 4 });
  bowled({ extraType: 'wide', extraRuns: 1 });
  bowled({ wicket: { kind: 'caught', fielder: 'Arjun Reddy' } });
  bowled({ extraType: 'legbye', extraRuns: 1 });
  for (let i = 0; i < 3; i++) bowled({ batRuns: 1 });
  bowled({ wicket: { kind: 'runout', fielder: 'Charan Teja' } });

  const card = buildScorecard(balls);
  const [first, , third] = balls;
  expect(card.batting[0]).toMatchObject({ name: first!.striker, out: 'caught', bowler: first!.bowler, fielder: 'Arjun Reddy' });
  expect(card.byType).toEqual({ wide: 1, noball: 0, bye: 0, legbye: 1 });
  expect(card.fallOfWickets).toEqual([
    { wicket: 1, runs: 5, overs: '0.2', batter: third!.wicket!.batter },
    { wicket: 2, runs: 9, overs: '1.1', batter: balls.at(-1)!.wicket!.batter },
  ]);
  expect(card.partnerships.map(({ runs, balls: faced }) => [runs, faced])).toEqual([[5, 2], [4, 5]]);
  expect(oversOf(balls)).toEqual([
    { over: 0, bowler: first!.bowler, runs: 9, wickets: 1, total: 9, totalWickets: 1, balls: balls.slice(0, 7) },
    { over: 1, bowler: balls[7]!.bowler, runs: 0, wickets: 1, total: 9, totalWickets: 2, balls: balls.slice(7) },
  ]);
});

it('rebuilds the state as it was after any earlier ball, across the innings break', () => {
  let state = newMatch(TEAMS, 2);
  const events: BallEvent[] = [];
  const mixed = [d({ batRuns: 1 }), wide, out, d({ batRuns: 4 }), noball, d({ batRuns: 3 }), d(), d({ batRuns: 6 })];
  for (let i = 0; i < 20; i++) {
    const r = applyBall(state, 'demo', mixed[i % mixed.length]!);
    events.push(r.event);
    state = r.next;
    expect(stateAfter(state, events), `after ball ${i + 1}`).toEqual(state);
    if (r.event.matchComplete) break;
    // Seen from later on, the same ball still gives the same state.
    if (i > 0) expect(stateAfter(state, events.slice(0, i)).lastSeq).toBe(i);
  }
  expect(events.some((e) => e.innings === 2)).toBe(true);
});
