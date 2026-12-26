import { describe, expect, it } from 'vitest';
import { answerFrom, ballsBehind, withInnings } from '../src/answer.js';
import { HELP, NOT_HELD, REFUSAL, STRANGER } from '../src/meaning.js';
import { followUp, guessMeaning, readByCode } from '../src/read.js';
import { applyBall, newMatch, type BallEvent, type MatchState, type WicketKind } from '../src/scoring.js';
import { nextDelivery, type Outcome } from '../src/simulator.js';
import { TEAMS } from '../src/teams.js';

// Asked of the live site on 26 December and declined, or answered about something close by. Every expected number
// is counted here from the balls, in the plainest way, and never with the code under test.
interface Match { state: MatchState; balls: BallEvent[] }
function randomMatch(seed: number, length: number): Match {
  let x = seed * 7919 + 1;
  const random = () => (x = (x * 48271) % 2147483647) / 2147483647;
  let state = newMatch(TEAMS, 20);
  const balls: BallEvent[] = [];
  while (balls.length < length) {
    const { event, next } = applyBall(state, 'demo', nextDelivery(state, random));
    if (event.matchComplete) break;
    balls.push(event);
    state = next;
  }
  return { state, balls };
}
type Step = Outcome | { out: WicketKind; fielder?: string };
function played(...steps: Step[]): Match {
  let state = newMatch(TEAMS, 20);
  const balls = steps.map((step) => {
    const delivery = typeof step === 'string' ? nextDelivery(state, () => 0.7, step)
      : { batRuns: 0, extraType: null, extraRuns: 0, wicket: { kind: step.out, fielder: step.fielder ?? null } };
    const { event, next } = applyBall(state, 'demo', delivery);
    state = next;
    return event;
  });
  return { state, balls };
}
const say = ({ state, balls }: Match, question: string) => answerFrom(withInnings(guessMeaning(question), state), state, balls);
const PLAYERS = TEAMS.flatMap((t) => t.players);
const namesIn = (answer: string) => PLAYERS.filter((name) => answer.includes(name)).toSorted();
const sum = (balls: BallEvent[], of: (b: BallEvent) => number) => balls.reduce((n, b) => n + of(b), 0);
const total = (balls: BallEvent[]) => sum(balls, (b) => b.totalRuns);
const bat = (balls: BallEvent[]) => sum(balls, (b) => b.batRuns);
const cost = (balls: BallEvent[]) => sum(balls, (b) => b.batRuns + (b.legal ? 0 : b.extraRuns));
const many = (test: (b: BallEvent) => boolean) => (balls: BallEvent[]) => balls.filter(test).length;
const [four, six, two] = [4, 6, 2].map((n) => many((b) => b.batRuns === n)) as [typeof total, typeof total, typeof total];
const boundary = many((b) => b.batRuns === 4 || b.batRuns === 6);
const dot = many((b) => b.legal && b.batRuns === 0);
const wicket = many((b) => b.wicket !== null && b.wicket.kind !== 'runout');
const faced = many((b) => b.extraType !== 'wide');
const legal = many((b) => b.legal);
const batter = (b: BallEvent) => b.striker;
const bowler = (b: BallEvent) => b.bowler;
const over = (b: BallEvent) => `${b.innings}.${b.over}`;
const now = (balls: BallEvent[]) => balls.filter((b) => b.innings === balls.at(-1)!.innings);
const groups = (balls: BallEvent[], by: (b: BallEvent) => string) => [...new Set(balls.map(by))].map((name) => ({ name, own: balls.filter((b) => by(b) === name) }));

// Matches of every length, from the first over to the last overs of the chase.
const MATCHES = Array.from({ length: 60 }, (_, i) => randomMatch(i + 1, 5 + ((i * 41) % 240)));
const overs = (from: number, to: number) => (balls: BallEvent[]) => now(balls).filter((b) => b.over >= from - 1 && b.over < to);
const whole = (balls: BallEvent[]) => balls;

describe('who has the most, or the least, of one thing', () => {
  type Row = [string, (b: BallEvent) => string, (own: BallEvent[]) => number, 'most' | 'least', ((balls: BallEvent[]) => BallEvent[])?];
  it.each<Row>([
    ['Who has bowled the most wides?', bowler, many((b) => b.extraType === 'wide'), 'most'],
    ['who bowled the most no balls', bowler, many((b) => b.extraType === 'noball'), 'most'],
    ['who gave away the most extras', bowler, (own) => sum(own, (b) => (b.legal ? 0 : b.extraRuns)), 'most'],
    ['Which bowler has gone for the most sixes?', bowler, six, 'most'],
    ['who leaked the most boundaries', bowler, boundary, 'most'],
    ['Who faced the most dot balls?', batter, dot, 'most'],
    ['kisne sabse zyada dot balls khele', batter, dot, 'most'],
    ['who hit the most twos', batter, two, 'most'],
    ['who has scored the most', batter, bat, 'most'],
    ['Who has scored the fewest runs?', batter, bat, 'least'],
    ['lowest individual score', batter, bat, 'least'],
    ['kis bowler ne sabse kam run diye', bowler, cost, 'least'],
    ['Who has bowled the fewest overs?', bowler, legal, 'least'],
    ['Who scored the most runs in the powerplay?', batter, bat, 'most', overs(1, 6)],
    ['top scorer in the powerplay', batter, bat, 'most', overs(1, 6)],
    ['Who hit the most sixes in the middle overs?', batter, six, 'most', overs(7, 15)],
    ['most dot balls in the death overs', batter, dot, 'most', overs(16, 20)],
    ['Who took the most wickets in over 3?', bowler, wicket, 'most', overs(3, 3)],
    ['who conceded the most runs in over 2', bowler, cost, 'most', overs(2, 2)],
  ])('%s', (question, by, value, want, part = whole) => {
    for (const match of MATCHES) {
      const answer = say(match, question);
      const all = groups(part(match.balls), by).filter(({ own }) => (by === batter ? faced(own) : legal(own)) > 0).map(({ name, own }) => ({ name, n: value(own) }));
      if (!all.length) { expect(answer).toMatch(/not been bowled|not (?:been )?bowled|No ball has been bowled/); continue; }
      const best = (want === 'most' ? Math.max : Math.min)(...all.map((x) => x.n));
      if (want === 'most' && !best) { expect(answer).toMatch(/^There ha(?:s|ve) been no /); continue; }
      const names = all.filter((x) => x.n === best).map((x) => x.name).toSorted();
      if (names.length > 4) expect(answer).toContain(`and ${names.length - 3} others`);
      else expect(namesIn(answer)).toEqual(names);
      expect(Number(/: (\d+)\.(\d)(?: each)?\.$/.exec(answer)?.slice(1).reduce((a, b) => `${Number(a) * 6 + Number(b)}`) ?? /: (\d+)/.exec(answer)![1])).toBe(best);
    }
  });

  it.each<[string, (b: BallEvent) => string, (own: BallEvent[]) => number, 'most' | 'least', (balls: BallEvent[]) => BallEvent[]]>([
    ['Which batter has the lowest strike rate?', batter, (own) => (bat(own) * 100) / faced(own), 'least', whole],
    ['Who has the best strike rate in the last 5 overs?', batter, (own) => (bat(own) * 100) / faced(own), 'most', (balls) => lastWhole(balls, 5)],
    ['best economy in the powerplay', bowler, (own) => (cost(own) * 6) / legal(own), 'least', overs(1, 6)],
    ['who has the worst economy in the middle overs', bowler, (own) => (cost(own) * 6) / legal(own), 'most', overs(7, 15)],
  ])('%s', (question, by, value, want, part) => {
    let answered = 0;
    for (const match of MATCHES) {
      const all = groups(part(match.balls), by).filter(({ own }) => (by === batter ? faced(own) : legal(own)) >= 6).map(({ name, own }) => ({ name, n: value(own) }));
      const answer = say(match, question);
      if (!all.length) { expect(answer).toMatch(/nothing to compare|not been bowled|complete/); continue; }
      const best = (want === 'most' ? Math.max : Math.min)(...all.map((x) => x.n));
      expect(answer).toContain(`: ${best.toFixed(2)}`);
      expect(namesIn(answer)).toEqual(all.filter((x) => x.n === best).map((x) => x.name).toSorted());
      answered++;
    }
    expect(answered).toBeGreaterThan(20);
  });

  it('counts only one bowler when the question names him', () => {
    for (const match of MATCHES) {
      const name = match.balls[0]!.bowler;
      const all = groups(match.balls.filter((b) => b.bowler === name), batter).filter(({ own }) => faced(own) > 0).map((x) => ({ name: x.name, n: bat(x.own) }));
      const best = Math.max(...all.map((x) => x.n));
      const answer = say(match, `Who has scored the most off ${name}?`);
      if (!best) expect(answer).toMatch(/^There have been no runs/);
      else if (all.filter((x) => x.n === best).length < 5) expect(namesIn(answer)).toEqual([...all.filter((x) => x.n === best).map((x) => x.name), name].toSorted());
    }
  });
});

const lastWhole = (balls: BallEvent[], n: number) => {
  const own = now(balls);
  const done = own.filter((b) => b.overComplete).map((b) => b.over).slice(-n);
  return done.length < n ? [] : own.filter((b) => done.includes(b.over));
};

describe('everyone with so many of one thing, or with none', () => {
  it.each<[string, (b: BallEvent) => string, (own: BallEvent[]) => number, number]>([
    ['Who has taken 2 or more wickets?', bowler, wicket, 2], ['who has taken more than one wicket', bowler, wicket, 2], ['which bowlers have 2 wickets', bowler, wicket, 2],
    ['Did anyone take a five wicket haul?', bowler, wicket, 5], ['How many bowlers have taken a wicket?', bowler, wicket, 1], ['has anyone bowled a no ball', bowler, many((b) => b.extraType === 'noball'), 1],
    ['Which batters have hit a six?', batter, six, 1], ['Who has hit at least 3 sixes?', batter, six, 3], ['how many batters have made more than 20 runs', batter, bat, 21],
    ['who has scored over 30 runs', batter, bat, 31], ['How many batters have scored 30 or more?', batter, bat, 30], ['who has 50 plus', batter, bat, 50],
    ['which bowlers have conceded more than 30 runs?', bowler, cost, 31],
  ])('%s', (question, by, value, least) => {
    for (const match of MATCHES) {
      const found = groups(match.balls, by).map(({ name, own }) => ({ name, n: value(own) })).filter((x) => x.n >= least);
      const answer = say(match, question);
      expect(namesIn(answer)).toEqual(found.map((x) => x.name).toSorted());
      for (const { name, n } of found) expect(answer).toContain(`${name} ${n}`);
      if (!found.length) expect(answer).toMatch(/^No (?:batter|bowler) has /);
    }
  });
  it.each<[string, (b: BallEvent) => string, (own: BallEvent[]) => number]>([
    ['Which bowler has not taken a wicket?', bowler, wicket], ['Who is yet to take a wicket?', bowler, wicket], ['Who has not hit a boundary?', batter, boundary],
  ])('%s', (question, by, value) => {
    for (const match of MATCHES) {
      const none = groups(now(match.balls), by).filter(({ own }) => (by === batter ? faced(own) : legal(own)) > 0 && value(own) === 0);
      expect(namesIn(say(match, question))).toEqual(none.map((x) => x.name).toSorted());
    }
  });
  it('knows who has bowled a full quota', () => {
    for (const match of MATCHES) {
      const done = groups(match.balls, bowler).filter(({ own }) => legal(own) === 24).map((x) => x.name).toSorted();
      for (const question of ['Which bowler has bowled his full quota?', 'who has bowled 4 overs']) expect(namesIn(say(match, question))).toEqual(done);
    }
  });
});

describe('overs, by what was in them', () => {
  it.each<[string, (own: BallEvent[]) => number, 'most' | number | 'none', ((b: BallEvent[]) => BallEvent[])?]>([
    ['Which over had the most dot balls?', dot, 'most'], ['which over had the most sixes', six, 'most'], ['kis over me sabse zyada chhakke lage', six, 'most'],
    ['How many overs had a six?', six, 1], ['Which overs had a wicket?', many((b) => b.wicket !== null), 1], ['Which overs went for 10 or more runs?', total, 10], ['how many overs had more than 10 runs', total, 11],
    ['How many overs had no boundary?', boundary, 'none', now], ['overs without a boundary', boundary, 'none', now], ['Which overs had no wicket?', many((b) => b.wicket !== null), 'none', now],
  ])('%s', (question, value, want, part = whole) => {
    for (const match of MATCHES) {
      const all = groups(part(match.balls), over).map(({ own }) => ({ own, n: value(own), number: own[0]!.over + 1, team: own[0]!.battingTeam }));
      const answer = say(match, question);
      if (want === 'most') {
        const best = Math.max(...all.map((x) => x.n));
        const first = all.find((x) => x.n === best)!;
        if (!best) expect(answer).toMatch(/^There has been no/);
        else expect(answer).toContain(`Over ${first.number} of the ${first.team} innings had the most`);
        if (best) expect(answer).toContain(`: ${best}, with ${first.own[0]!.bowler} bowling`);
        continue;
      }
      const found = all.filter((x) => (want === 'none' ? x.n === 0 && x.own.at(-1)!.overComplete : x.n >= want));
      if (!found.length) { expect(answer).toMatch(/^(?:No over had|Every whole over|No whole over)/); continue; }
      expect(answer).toMatch(new RegExp(`^${found.length} overs? `));
      for (const team of TEAMS) {
        const own = found.filter((x) => x.team === team.name).map((x) => x.number);
        const said = /: (.+)\.$/.exec(answer)![1]!.split(', and over ').find((words) => words.includes(team.name) || !words.includes(' innings'));
        if (own.length) expect([...said!.replace(/\(\d+\)/g, '').matchAll(/\d+/g)].map(([n]) => Number(n))).toEqual(own);
      }
    }
  });
});

describe('a part of the match', () => {
  const rate = (balls: BallEvent[]) => ((total(balls) * 6) / legal(balls)).toFixed(2);
  it('gives the run rate in some overs', () => {
    for (const match of MATCHES) {
      const part = overs(1, 6)(match.balls);
      expect(say(match, 'What is the run rate in the powerplay?')).toContain(` ${rate(part)}: ${total(part)} run`);
      const last = lastWhole(match.balls, 2);
      if (last.length) expect(say(match, 'What was the run rate in the last 2 overs?')).toContain(` ${rate(last)}: ${total(last)} run`);
    }
  });
  it.each([6, 12, 30])('counts the last %i balls', (n) => {
    for (const match of MATCHES) {
      const own = now(match.balls);
      const at = own.length - 1 - own.toReversed().map((b) => (b.legal ? 1 : 0)).findIndex((_, i, all) => all.slice(0, i + 1).reduce<number>((a, b) => a + b, 0) === n);
      const answer = say(match, `How many runs in the last ${n} balls?`);
      if (legal(own) < n) { expect(answer).toMatch(/^Only \d+ legal balls? /); continue; }
      const part = own.slice(at);
      expect(legal(part)).toBe(n);
      expect(answer).toContain(`brought ${total(part)} run`);
      expect(answer).toContain(`and ${part.filter((b) => b.wicket).length} wicket`);
      expect(say(match, `How many dot balls in the last ${n} balls?`)).toMatch(new RegExp(`been ${dot(part) || 'no'} dot ball`));
    }
  });
  it.each(['Which team scored more in the powerplay?', 'compare the powerplays', 'which team had a better powerplay'])('both sides: %s', (question) => {
    for (const match of MATCHES) {
      const answer = say(match, question);
      for (const team of TEAMS) {
        const part = match.balls.filter((b) => b.battingTeam === team.name && b.over < 6);
        expect(answer).toContain(part.length ? `${total(part) || 'no'} run${total(part) === 1 ? '' : 's'} in over` : `${team.name} have not batted yet.`);
      }
    }
  });
  it('tells the first innings from the one going on', () => {
    for (const match of MATCHES) {
      const first = match.balls.filter((b) => b.innings === 1);
      const answer = say(match, 'How many sixes in the previous innings?');
      if (match.state.innings === 1) expect(answer).toBe(NOT_HELD);
      else expect(answer).toBe(`There ${six(first) === 1 ? 'has' : 'have'} been ${six(first) || 'no'} six${six(first) === 1 ? '' : 'es'} in the ${TEAMS[0].name} innings.`);
    }
  });
  it.each(['How many runs have been scored in the match?', 'total runs in the match', 'What is the total number of runs scored in the match?'])('%s', (question) => {
    for (const match of MATCHES) expect(say(match, question)).toContain(` ${total(match.balls)} runs in the match so far`);
  });
  it('counts wickets and balls of both innings', () => {
    for (const match of MATCHES) {
      const out = match.balls.filter((b) => b.wicket).length;
      expect(say(match, 'How many wickets have fallen in the whole match?')).toMatch(new RegExp(`^${out || 'No'} wicket`));
      expect(say(match, 'How many balls have been bowled in the match?')).toMatch(new RegExp(`^${legal(match.balls)} legal ball`));
    }
  });
  it('gives the score halfway', () => {
    const match = MATCHES.find((m) => now(m.balls).some((b) => b.over === 9 && b.overComplete))!;
    const end = now(match.balls).find((b) => b.over === 9 && b.overComplete)!;
    expect(say(match, 'What was the score at the halfway stage?')).toBe(`${end.battingTeam} were ${end.score.runs}/${end.score.wickets} after 10 overs.`);
  });
});

describe('one ball', () => {
  it('finds the ball by its number, in the innings asked about', () => {
    for (const match of MATCHES) {
      const own = now(match.balls);
      for (const b of [own.find((x) => x.legal)!, own.findLast((x) => x.legal)!]) {
        for (const question of [`What happened at ${b.over}.${b.ball}?`, `What was the score at ${b.over}.${b.ball} overs?`, `who bowled ball ${b.over}.${b.ball}`]) {
          const answer = say(match, question);
          expect(answer).toMatch(new RegExp(`^Ball ${b.over}\\.${b.ball} of the ${b.battingTeam} innings, ${b.bowler} to ${b.striker}: `));
          expect(answer).toContain(`The score was then ${b.score.runs}/${b.score.wickets}.`);
          if (b.wicket) expect(answer).toContain(b.wicket.batter);
        }
      }
    }
  });
  const match = MATCHES.find((m) => m.state.innings === 2 && m.state.legalBalls > 40)!;
  const inn = (n: 1 | 2) => match.balls.filter((b) => b.innings === n);
  it.each<[string, 1 | 2, number, number]>([
    ['What happened on the first ball of over 3?', 2, 2, 1], ['what happened on the third ball of the 5th over', 2, 4, 3], ['What happened at 2.3 in the first innings?', 1, 2, 3],
    ['score after the 4th ball of over 2', 2, 1, 4],
  ])('%s', (question, innings, at, ball) => {
    const b = inn(innings).find((x) => x.over === at && x.legal && x.ball === ball)!;
    expect(say(match, question)).toContain(`Ball ${at}.${ball} of the ${b.battingTeam} innings, ${b.bowler} to ${b.striker}: `);
  });
  it('finds the last ball of an over, and says when there is none yet', () => {
    const b = inn(2).findLast((x) => x.over === 4)!;
    expect(say(match, 'what happened on the last ball of over 5')).toContain(`The last ball of over 5 of the ${b.battingTeam} innings, ${b.bowler} to ${b.striker}: `);
    expect(say(match, 'What happened at 19.6?')).toBe(`Ball 19.6 has not been bowled in the ${TEAMS[1].name} innings yet.`);
  });
  it('keeps more of a question than the ball to the rules, or refuses', () => {
    expect(say(match, `How many sixes did ${match.balls[0]!.striker} hit at 2.3?`)).toBe(REFUSAL);
  });
});

describe('pairs, wickets and the batting order', () => {
  const stands = (balls: BallEvent[]) => balls.reduce<BallEvent[][]>((all, b, i) => {
    if (!i || balls[i - 1]!.wicket) all.push([]);
    all.at(-1)!.push(b);
    return all;
  }, []);
  it('gives the pair of a wicket, and the one the last wicket ended', () => {
    for (const match of MATCHES) {
      const all = stands(now(match.balls));
      const second = say(match, 'What is the partnership for the second wicket?');
      if (all[1]) { expect(second).toContain(`added ${total(all[1])} run`); expect(second).toContain(`from ${faced(all[1])} ball`); } else expect(second).toMatch(/no pair for the second wicket/);
      const ended = all.filter((s) => s.at(-1)!.wicket);
      const last = say(match, 'how big was the last partnership');
      if (ended.length) expect(last).toContain(`added ${total(ended.at(-1)!)} run`); else expect(last).toMatch(/^No wicket has fallen yet/);
    }
  });
  it('adds up what two named batters made together', () => {
    for (const match of MATCHES) {
      const [stand] = stands(match.balls);
      const [a, b] = [match.balls[0]!.striker, match.balls[0]!.nonStriker];
      expect(say(match, `How many runs did ${a} and ${b} put on?`)).toContain(`added ${total(stand!)} run`);
      expect(say(match, `${a} and ${b} partnership`)).toContain(`added ${total(stand!)} run`);
    }
  });
  it('knows the order: who bats where, who follows, when each came in', () => {
    for (const { state, balls } of MATCHES) {
      const side = state.teams[state.innings - 1]!.players;
      expect(say({ state, balls }, "Who's batting at number 3?")).toMatch(new RegExp(`^${side[2]} bats at number 3 `));
      expect(say({ state, balls }, `who comes in after ${side[3]}`)).toMatch(new RegExp(`^${side[4]} bats at number 5 `));
      const came = now(balls).findIndex((b) => b.striker === side[3] || b.nonStriker === side[3]);
      const answer = say({ state, balls }, `When did ${side[3]} come in to bat?`);
      if (came < 0) expect(answer).toMatch(/has not batted in this match yet, and is number 4/);
      else { const before = now(balls)[came - 1]!; expect(answer).toContain(`came in at number 4, after ball ${before.over}.${before.ball} of the ${before.battingTeam} innings, with the score on ${before.score.runs}/${before.score.wickets}.`); }
    }
  });
  it('gives the score when a batter got out, and who was out first', () => {
    for (const match of MATCHES) {
      const out = now(match.balls).filter((b) => b.wicket);
      if (!out.length) continue;
      const last = out.at(-1)!;
      expect(say(match, `What was the score when ${last.wicket!.batter} got out?`)).toContain(`were ${last.score.runs}/${last.score.wickets} at ball ${last.over}.${last.ball}`);
      for (const question of ['Who was the first batter to get out?', 'who got out first', 'who took the first wicket']) expect(say(match, question)).toContain(`when the first wicket fell: ${out[0]!.wicket!.batter}`);
      const three = say(match, 'How did the last three wickets fall?');
      for (const b of out.slice(-3)) expect(three).toContain(`${b.wicket!.batter} was `);
      if (out.length < 3) expect(three).toMatch(/^Only \d wickets? ha/);
    }
  });
  it('lists the early exits, the golden ducks and the catches of the keeper', () => {
    for (const match of MATCHES) {
      const out = match.balls.filter((b) => b.wicket);
      const own = (name: string) => match.balls.filter((b) => b.striker === name);
      const low = out.map((b) => b.wicket!.batter).filter((name) => bat(own(name)) < 10);
      expect(namesIn(say(match, 'How many batters got out in single figures?'))).toEqual(low.toSorted());
      expect(namesIn(say(match, 'How many batters were out for a golden duck?'))).toEqual(low.filter((name) => faced(own(name)) === 1 && !bat(own(name))).toSorted());
      const behind = out.filter((b) => b.wicket!.kind === 'caught' && TEAMS.some((t) => t.players[0] === b.wicket!.fielder));
      const answer = say(match, 'How many were caught behind?');
      for (const b of behind) expect(answer).toContain(`${b.wicket!.batter} (by ${b.wicket!.fielder})`);
      expect(answer).toMatch(behind.length ? new RegExp(`^${behind.length} batter`) : /^Nobody has been caught behind yet/);
    }
  });
  it('tells how the top scorer got out', () => {
    for (const match of MATCHES) {
      const all = groups(match.balls, batter).map((x) => ({ name: x.name, n: bat(x.own) }));
      const best = Math.max(...all.map((x) => x.n));
      const answer = say(match, 'Who dismissed the top scorer?');
      for (const { name } of all.filter((x) => x.n === best && best > 0)) expect(answer).toMatch(new RegExp(`${name} (?:was |is not out, on ${best} run)`));
    }
  });
});

describe('one player', () => {
  it('says when he hit his sixes, and what he ran', () => {
    for (const match of MATCHES) {
      const name = match.balls.at(-1)!.striker;
      const own = match.balls.filter((b) => b.striker === name);
      const hits = own.filter((b) => b.batRuns === 6);
      const answer = say(match, `In which over did ${name} hit his six?`);
      if (hits.length) for (const b of hits) expect(answer).toContain(`ball ${b.over}.${b.ball} off ${b.bowler}`); else expect(answer).toBe(`${name} has not hit a six in this match.`);
      const worth = sum(own, (b) => (b.batRuns >= 4 && b.batRuns !== 5 ? b.batRuns : 0));
      expect(say(match, `How many runs has ${name} run between the wickets?`)).toContain(`has run ${bat(own) - worth} of ${bat(own)} run`);
    }
  });
  it.each(['worst', 'most expensive', 'best', 'cheapest'])('his %s over', (which) => {
    for (const match of MATCHES) {
      const name = match.balls[0]!.bowler;
      const all = groups(match.balls.filter((b) => b.bowler === name), over).filter(({ own }) => own.at(-1)!.overComplete).map(({ own }) => cost(own));
      const answer = say(match, `What was ${name}'s ${which} over?`);
      if (!all.length) expect(answer).toMatch(/has not bowled a whole over/);
      else expect(answer).toContain(`innings: ${/worst|expensive/.test(which) ? Math.max(...all) : Math.min(...all)} run`);
    }
  });
  const match = MATCHES.find((m) => m.state.innings === 2 && m.state.legalBalls > 30)!;
  const [mum, hyd] = TEAMS;
  it.each([[`Which team does ${hyd.players[8]} play for?`, hyd], [`which team is ${mum.players[2]} in`, mum]])('%s', (question, team) => expect(say(match, question)).toMatch(new RegExp(` plays for ${team.name}\\.$`)));
  it('has he batted, has he bowled', () => {
    expect(say(match, `Has ${hyd.players[10]} batted yet?`)).toBe(`${hyd.players[10]} has not batted in this match yet.`);
    expect(say(match, `has ${hyd.players[0]} bowled`)).toBe(`${hyd.players[0]} is not one of the 5 bowlers in this match.`);
  });
  it('says how fast a fifty was, or what is still needed', () => {
    for (const { balls, state } of MATCHES) {
      const all = groups(balls, batter).flatMap(({ name, own }) => {
        const at = own.findIndex((_, i) => bat(own.slice(0, i + 1)) >= 50);
        return at < 0 ? [] : [{ name, n: faced(own.slice(0, at + 1)) }];
      });
      const answer = say({ balls, state }, 'Who has the fastest fifty?');
      if (!all.length) { expect(answer).toMatch(/^Nobody has reached 50 yet/); continue; }
      const best = Math.min(...all.map((x) => x.n));
      expect(all.filter((x) => x.n === best).map((x) => x.name)).toContain(namesIn(answer)[0]);
      expect(answer).toContain(`off ${best} balls`);
      expect(say({ balls, state }, `How many balls did ${all[0]!.name} take to reach 50?`)).toContain(`reached fifty off ${all[0]!.n} balls`);
    }
  });
  it.each(['kya {} pachas bana lega', 'Will {} get a fifty?', '{} pachas banayega kya'])('%s', (question) => {
    const name = match.balls.at(-1)!.striker;
    expect(say(match, question.replace('{}', name))).toBe(say(match, `how many more runs does ${name} need for his fifty`));
    expect(readByCode(question.replace('{}', name.split(' ')[1]!))).toMatchObject({ intent: 'to_milestone', player: name });
  });
  it('gives the share of the runs that came in boundaries', () => {
    for (const { balls, state } of MATCHES) {
      const own = now(balls);
      if (!total(own)) continue;
      expect(say({ balls, state }, 'What percentage of the runs came in boundaries?')).toContain(`${four(own) * 4 + six(own) * 6} of the ${total(own)} run`);
      expect(say({ balls, state }, 'What percentage of the runs came in boundaries?')).toContain(`${Math.round(((four(own) * 4 + six(own) * 6) * 100) / total(own))}%`);
    }
  });
});

describe('sixes, dot balls and wickets one after another', () => {
  const [bowled, caught] = [{ out: 'bowled' }, { out: 'caught', fielder: TEAMS[1].players[3]! }] as [Step, Step];
  it.each(['Did anyone hit back to back sixes?', 'has anyone hit two sixes in a row', 'Were there consecutive sixes?'])('%s', (question) => {
    expect(say(played('six', 'dot', 'six', 'single'), question)).toBe('No. The most sixes in a row so far is 1.');
    expect(say(played('four', 'six', 'six', 'dot'), question)).toMatch(/^Yes\. The most so far is 2 sixes in a row, by .+ from ball 0\.2 to 0\.3 /);
    expect(say(played('dot', 'dot'), question)).toBe('No. There has been no six yet.');
  });
  it.each(['Has there been a hat-trick?', 'any hat trick', 'did anyone take a hattrick'])('%s', (question) => {
    expect(say(played('dot', bowled, caught, bowled, 'dot'), question)).toMatch(/^Yes\. .+ took 3 wickets in 3 balls: /);
    expect(say(played('dot', bowled, caught, 'dot', bowled), question)).toMatch(/^No hat-trick so far\. .+ came closest, with 2 wickets in 2 balls/);
    expect(say(played('dot', bowled, 'dot'), question)).toBe('No hat-trick so far. Nobody has taken wickets with two balls in a row.');
  });
  it('does not give a bowler the run-outs, or the wickets of another', () => {
    const runout = { out: 'runout', fielder: TEAMS[1].players[3]! } as Step;
    expect(say(played(bowled, runout, caught), 'Has there been a hat-trick?')).toMatch(/^No hat-trick/);
    expect(say(played('dot', 'dot', 'dot', 'dot', bowled, caught, bowled), 'Has there been a hat-trick?')).toMatch(/^No hat-trick/);
  });
  it.each(['Did two wickets fall in consecutive balls?', 'two wickets in two balls?', 'Did they lose wickets in consecutive balls?'])('%s', (question) => {
    expect(say(played('dot', bowled, 'single', caught), question)).toBe('No. The most wickets in a row so far is 1.');
    expect(say(played('dot', bowled, caught), question)).toMatch(/^Yes\. The most so far is 2 wickets in a row, /);
  });
  it('does not join the end of one innings to the start of the next', () => {
    for (const { balls, state } of MATCHES) {
      let best = 0;
      let row = 0;
      balls.forEach((b, i) => { row = b.legal && !b.batRuns ? (balls[i - 1]?.innings === b.innings ? row : 0) + 1 : 0; best = Math.max(best, row); });
      if (best > 1) expect(say({ balls, state }, 'most dot balls in a row')).toContain(`The most so far is ${best} dot balls in a row`);
    }
  });
});

describe('where the match stands', () => {
  const chase = MATCHES.find((m) => m.state.innings === 2 && m.state.legalBalls > 40)!;
  const early = MATCHES.find((m) => m.state.innings === 1 && m.state.legalBalls > 6 && m.state.legalBalls < 30)!;
  const [mum, hyd] = TEAMS;
  const { state } = chase;
  it.each(['What over are we in?', 'which innings is this', 'abhi kaun sa over chal raha hai', 'Is the innings over?'])('%s', (question) => {
    expect(say(chase, question)).toContain(`This is over ${Math.floor(state.legalBalls / 6) + 1} of the ${hyd.name} innings, the second innings`);
    expect(say(early, question)).toContain(`of the ${mum.name} innings, the first innings`);
  });
  it.each(['How many overs is this match?', 'how long is the match', 'Is this a T20?'])('%s', (question) => expect(say(chase, question)).toMatch(/^Each side bats for 20 overs\./));
  it.each(['Are we in the powerplay?', 'when does the powerplay end', 'is powerplay over'])('%s', (question) => {
    expect(say(early, question)).toMatch(/^The powerplay is still on/);
    const end = now(chase.balls).find((b) => b.over === 5 && b.overComplete)!;
    expect(say(chase, question)).toContain(`The powerplay is over.`);
    expect(say(chase, question)).toContain(`They were ${end.score.runs}/${end.score.wickets} at the end of it.`);
  });
  it('gives the score with the target', () => {
    for (const question of ["What's the current score and the target?", 'score aur target']) {
      expect(say(chase, question)).toBe(`${say(chase, 'score')} ${say(chase, 'target')}`);
    }
  });
  it('says if the chase keeps up with the rate', () => {
    for (const match of MATCHES.filter((m) => m.state.innings === 2)) {
      const { runs, legalBalls, target } = match.state;
      const isAhead = legalBalls ? runs / legalBalls >= (target! - runs) / (120 - legalBalls) : false;
      expect(say(match, 'are they ahead of the required rate')).toContain(isAhead ? 'ahead of the rate' : 'behind the rate');
    }
    expect(say(early, 'are they on track')).toMatch(/^There is no target yet/);
  });
  it.each(['If they score at this rate, will they win?', 'at this rate will they get there', 'will they make it at this pace', 'Are they scoring fast enough?', 'isi rate se jeet jayenge kya'])('%s', (question) => {
    expect(say(chase, question)).toBe(say(chase, 'are they on track'));
  });
  it('projects a total only while there is no target', () => {
    expect(say(early, 'What will the final score be at this rate?')).toBe(say(early, 'projected score'));
    expect(say(chase, 'How many runs will they get at this rate?')).toMatch(/^Hyderabad Hawks are chasing, so there is no projected total\./);
  });
  it('answers both halves of "who is the top scorer and who is the best bowler"', () => {
    for (const match of [chase, early]) for (const question of ['who is the top scorer and who is the best bowler', 'top scorer and top wicket taker']) {
      expect(say(match, question)).toBe(`${say(match, 'who is the top scorer')} ${say(match, 'who is the best bowler')}`);
    }
  });
  it.each(['Who will win?', 'kaun jeetega', 'will they win', 'is it close', 'Who is winning?'])('odds, and no promise: %s', (question) => {
    expect(say(chase, question)).toMatch(/% chance of winning/);
    expect(say(early, question)).toMatch(/^It is too early to say/);
  });
  it('never writes "a 8%" or "a 11%"', () => {
    for (const match of MATCHES) expect(say(match, 'win chance')).not.toMatch(/\ba (?:8|11%|18%)/);
  });
  it.each(['hi', 'Hello!', 'help', 'what can you do?', 'What can I ask?', 'thanks', 'who are you'])('%s', (question) => {
    expect(say(chase, question)).toBe(HELP);
    expect(answerFrom(guessMeaning(question), newMatch(TEAMS, 20), [])).toBe(HELP);
  });
  it('is not taken in by an innings that has not begun', () => {
    expect(say(early, `How many runs did ${hyd.name} make?`)).toBe(`${hyd.name} have not batted yet in this match.`);
    expect(say(early, `how many wickets did ${hyd.name} lose`)).toBe(`${hyd.name} have not batted yet in this match.`);
    expect(say(early, `how many sixes did ${hyd.name} hit`)).toBe(`${hyd.name} have not batted yet in this match.`);
    expect(say(early, `How many bowlers have ${mum.name} used?`)).toBe(`${mum.name} have not bowled yet in this match.`);
  });
});

describe('the words around a question', () => {
  const match = MATCHES.find((m) => m.state.innings === 2 && m.state.legalBalls > 60)!;
  const [mum, hyd] = TEAMS;
  const last = match.balls.at(-1)!;
  // Each pair must get the same answer. The second wording has long been read well.
  it.each([
    ['कौन सी टीम जीत रही है?', 'who is winning'], ['सबसे अच्छा गेंदबाज कौन है?', 'best bowler'], ['पावरप्ले में कितने रन बने?', 'how many runs in the powerplay'],
    ['आखिरी गेंद पर क्या हुआ?', 'what happened on the last ball'], ['रन रेट क्या है?', 'what is the run rate'], ['मुंबई का स्कोर क्या है?', 'mumbai score'], ['हैदराबाद को कितने रन चाहिए?', 'target'],
    ['పరుగులు ఎన్ని?', 'score'], ['రన్ రేట్ ఎంత?', 'run rate'], ['చివరి వికెట్ ఎవరిది?', 'last wicket'], ['யார் பந்து வீசுகிறார்?', 'who is bowling'],
    ['kitni ball bachi hai', 'how many balls left'], ['hyderabad ko kitne run chahiye', 'target'], ['aakhri wicket kaun le gaya', 'last wicket'], ['last ball pe kya hua', 'last ball'],
    ['teesre over me kitne run bane', 'how many runs in over 3'], ['पाँचवें ओवर में कितने विकेट गिरे?', 'how many wickets in over 5'], ['Hawks ne kitne run banaye', 'score'],
    ['hoo is batting', 'who is batting'], ['run rate reqd', 'required run rate'], ['whos the bowlr rite now', 'who is bowling'], ['asking rate', 'required rate'], ['how many runs to win', 'target'],
    ['Tell me about the last wicket', 'last wicket'], ['What just happened?', 'last ball'], ['Did I miss anything?', 'summary'], ['what was the most productive over', 'biggest over'],
    ['pick of the bowlers', 'best bowler'], ['how did the first innings end', `${mum.name} score`], ['how many overs did mumbai bat', 'mumbai score'], ['how many wickets are there left', 'wickets left'],
    ['Who is the best bowler today?', 'best bowler'], ['who hit the first six of the match', 'first six'],
  ])('%s', (question, same) => {
    expect(say(match, question)).toBe(say(match, same));
    expect([REFUSAL, NOT_HELD, STRANGER]).not.toContain(say(match, question));
  });
  it('knows a player by a surname with a word it does not know beside it, and still not a stranger', () => {
    const surname = last.striker.split(' ')[1]!;
    expect(say(match, `is ${surname} playing well`)).toContain(last.striker);
    expect(say(match, `is ${surname} tired`)).not.toBe(STRANGER);
    for (const question of ['Shafali Varma runs', 'Arjun Tendulkar score', 'Suresh Raina ka score']) expect([STRANGER, REFUSAL]).toContain(say(match, question));
  });
  it('takes "they" to be the team of the question before', () => {
    expect(followUp('How many wickets did they lose?', [`What is the score of ${mum.name}?`, ''])).toBe(`How many wickets did ${mum.name} lose?`);
    expect(followUp('what is their run rate', [`${hyd.name} score`, ''])).toBe(`what is ${hyd.name}'s run rate`);
    expect(followUp('How many do they need?', ['What is the score?', ''])).toBe('How many do they need?');
    expect(followUp('Which bowler has bowled his full quota?')).toBe('Which bowler has bowled his full quota?');
  });
});

describe('what a fan says, and the plain words for it', () => {
  const chase = MATCHES.find((m) => m.state.innings === 2 && m.state.legalBalls > 60)!;
  const early = MATCHES.find((m) => m.state.innings === 1 && m.state.legalBalls > 60)!;
  const [mum, hyd] = TEAMS;
  const taker = chase.balls.find((b) => b.wicket && b.wicket.kind !== 'runout')!;
  const surname = (name: string) => name.split(' ')[1]!;
  const [out, bowler, now_] = [surname(taker.wicket!.batter), surname(taker.bowler), surname(chase.balls.at(-1)!.striker)];
  // Each pair must get the same answer, in the first innings and in the chase.
  it.each([
    ['who has hit the most maximums', 'who has hit the most sixes'], ["who's been tonked for the most maximums", 'which bowler has been hit for the most sixes'], ['which guy has cleared the ropes the most', 'who hit the most sixes'],
    [`has ${out} gone back to the hut`, `how did ${out} get out`], [`who sent ${out} packing`, `who dismissed ${out}`], [`Was ${out} out stumped?`, `how did ${out} get out`], [`is ${out} still there`, `how did ${out} get out`],
    ["who's out there in the middle", 'who is batting'], ["who's got the ball in hand", 'who is bowling'], ["who's facing", 'who is batting'], ["Who's in?", 'who is batting'], ['who are the not out batters', 'who is batting'], ['abhi bowler kaun hai', 'who is bowling'],
    ["who's the most miserly bowler", 'best economy'], ['which bowler has been taken to the cleaners', 'who has conceded the most runs'], ['how many freebies have been bowled', 'how many extras'], ['how much did extras contribute', 'how many extras'],
    ['gimme the scoreline', 'score'], ['Give me the current state of play', 'score'], ['सध्या स्कोअर किती आहे', 'score'], ['how many have they lost', 'wickets'], ['how many down are they', 'wickets'], ['ab tak kitne wicket gir gaye', 'wickets'],
    ['how did the last man get out', 'last wicket'], ['who was the last man to walk back', 'last wicket'], ['who got out just now', 'last wicket'], ["Who's the last man out?", 'last wicket'], ['pehla wicket kisne liya', 'how did the first wicket fall'],
    ['how quickly are they scoring', 'run rate'], ['how many runs per over are they making', 'run rate'], ["What's the difference between the two teams' run rates?", 'run rate'], ['abhi run rate kya chal raha hai', 'run rate'],
    ['where will they end up at this rate', 'projected score'], ['kitne ka target ban sakta hai', 'projected score'], ['What total will they reach?', 'projected score'], ['What will the final score be?', 'projected score'], ['How many runs will they score?', 'projected score'], ['what will be the final score', 'projected score'], ['what total are they heading for', 'projected score'],
    ['Who has been the standout performer?', 'who is playing well'], ['Is this the last over?', 'what over is it'], ['what is happening in this over', 'how many runs in this over'],
    ['quick update please', 'summary'], ['show me the scorecard', 'summary'], ['tell me about the match', 'summary'], ['how are they doing', 'summary'], ['just joined, whats happening', "what's happening"],
    ['What do they need to win from here?', 'target'], ["what's the chase looking like", 'target'], ['how far are they from the target', 'target'], ['how many to get', 'target'], ['कितने रन चाहिए जीतने के लिए', 'target'],
    ['What is the probability that they win?', 'win chance'], ['is there a chance of a tie', 'win chance'], ['were they ahead at this stage', 'are they ahead'],
    ["what's the most runs in an over", 'biggest over'], ['sabse mehnga over kaunsa tha', 'biggest over'], ['sabse bada over kaunsa tha', 'biggest over'], ["what's the lowest over", 'cheapest over'], ['Was that a good over?', 'last over'], ['Explain the last over', 'last over'],
    ['how did the previous over go', 'last over'], ['how many overs were maidens', 'any maidens'], ['kaun sa bowler sabse accha hai', 'best bowler'], ['sabse accha bowler kaun hai aaj', 'best bowler'], ['who has bowled the best', 'best bowler'],
    ['Who top scored?', 'top scorer'], ['who contributed the most to the total', 'top scorer'], ['யார் அதிக ரன்கள் எடுத்தார்கள்', 'top scorer'], ['ಯಾರು ಬ್ಯಾಟಿಂಗ್ ಮಾಡುತ್ತಿದ್ದಾರೆ', 'who is batting'],
    ['who is coming in next', 'who is yet to bat'], ['Who is the next batter?', 'who is yet to bat'], ['which batter got out first', 'who got out first'], ['which batter was the first to get out', 'who got out first'], ['which batter got out last', 'last wicket'],
    ['tell me about over 7', 'over 7'], ['summarise over 7', 'over 7'], ['recap the last three overs', 'last three overs'], ['Tell me about the last over', 'last over'], ['what does the scoreboard say', 'show me the scorecard'],
    ['which batsmen are yet to come', 'who is yet to bat'], ['How many batsmen are left?', 'who is yet to bat'], ['How many balls are left in the innings?', 'balls left'], ['kaun kaun out ho gaya', 'fall of wickets'], ['How many overs since the last wicket?', 'balls since the last wicket'],
    ["how's the partnership going", 'partnership'], ['How many balls has the partnership lasted?', 'partnership'], ['how many runs since the last wicket', 'partnership'], ['who are the two batsmen out there', 'who is batting'], ['abhi kaun khel raha hai', 'who is batting'],
    ["What's the best bowling performance today?", 'best bowler'], ['who has the worst figures', 'most expensive bowler'], ['sabse kharab bowler kaun hai', 'most expensive bowler'], ['kis bowler ko sabse zyada pitayi hui', 'who conceded the most runs'],
    ['How many times has the ball gone for six?', 'sixes'], ['six count', 'sixes'], ['how many sixes so far', 'sixes'], ['lbw decisions today?', 'how many lbws'], ['kaun sa over sabse mehnga tha', 'biggest over'], ['which over was best for batting', 'biggest over'],
    ['how long until the innings ends', 'overs left'], ['when does the innings finish', 'overs left'], ['how many balls remain', 'balls left'], ['how many wickets since the powerplay', 'how many wickets in overs 7 to 20'], ['What was the total at the halfway mark?', 'score after 10 overs'],
    ['who bats at 3', 'who bats at number 3'], ['who will come in next', 'who is yet to bat'], ['agla batsman kaun hai', 'who is yet to bat'], ['kitne batsman bache hai', 'who is yet to bat'], ['kitna target milega', 'projected score'], ['who are they playing against', 'which teams are playing'],
    ['what format is this', 'how long is the match'], ['is Mumbai batting first', 'who batted first'], ['kaun kaun bowling kar chuka hai', 'which bowlers have bowled'], ['Tell me something interesting about this match', 'summary'], ['match kaun jeetega', 'who will win'],
    [`who got ${out}`, `how did ${out} get out`], [`bowler who got ${out} out`, `how did ${out} get out`], [`Did ${bowler} get hit for any sixes?`, `how many sixes has ${bowler} conceded`], [`How many boundaries has ${bowler} given away?`, `boundaries off ${bowler}`],
    [`${now_} kitne pe hai`, now_], [`kitne over bowling ki ${bowler} ne`, bowler], ['what about the 4th over', 'over 4'],
    ['which partnership was the longest in balls', 'longest partnership'], ['Which wicket pair added the most runs?', 'highest partnership'], ['How long did the opening stand last?', 'opening stand'], ['How many runs were added for the second wicket?', 'second wicket partnership'],
    ['Which batter got out cheaply?', 'who got out in single figures'], ['who has the slowest strike rate', 'who has the lowest strike rate'], ["who's on fire", 'who is playing well'], ['aaj ka best player kaun hai', 'who is the best player'],
    [`${bowler} ne kitne run diye`, `how many runs has ${bowler} conceded`], [`${bowler} ko kitne chhakke pade`, `how many sixes has ${bowler} conceded`], [`did ${bowler} get anyone?`, `who did ${bowler} dismiss`], [`How many batters did ${bowler} dismiss?`, `who did ${bowler} dismiss`],
    [`how many runs an over is ${bowler} giving`, `${bowler} economy`], [`has ${bowler} finished his spell`, `has ${bowler} bowled`], [`what is ${now_} on right now`, `${now_} score`], [`how quickly is ${now_} scoring`, `${now_} score`], [`is ${now_} in form`, `${now_} score`], [`${now_} ne kitni gend kheli`, `${now_} score`],
    ['Is anyone on 50?', 'has anyone scored a fifty'], ['did they win', 'who won'], ['are these real players', 'is this a real match'],
  ])('%s', (question, same) => {
    for (const match of [chase, early]) expect(say(match, question)).toBe(say(match, same));
    expect([REFUSAL, NOT_HELD, STRANGER]).not.toContain(say(chase, question));
  });

  it('knows which bowlers can still bowl', () => {
    for (const match of MATCHES) {
      const answer = say(match, 'who has overs left');
      const side = TEAMS[2 - match.state.innings]!.players.slice(-5);
      for (const name of side) {
        const left = 24 - now(match.balls).filter((b) => b.bowler === name && b.legal).length;
        expect(answer).toContain(left ? `${name} has ${left % 6 ? `${Math.floor(left / 6)}.${left % 6}` : left / 6} of 4 overs left` : `${name} has no overs left`);
      }
    }
  });
  it('knows the ball that took a team to a number of runs', () => {
    for (const match of MATCHES) for (const [question, runs] of [['When did they reach 50?', 50], ['how many balls did it take to get to 100', 100], ['when did they bring up their hundred', 100], ['How many overs did it take to get to 75?', 75]] as const) {
      const own = now(match.balls);
      const at = own.findIndex((b) => total(own.slice(0, own.indexOf(b) + 1)) >= runs);
      const answer = say(match, question);
      if (at < 0) expect(answer).toMatch(new RegExp(`have not reached ${runs} yet\\. They are ${total(own)}/|did not reach ${runs}`));
      else expect(answer).toContain(`reached ${runs} at ball ${own[at]!.over}.${own[at]!.ball}, after ${legal(own.slice(0, at + 1))} legal balls, with `);
    }
    expect(say(early, `When did ${hyd!.name} reach 50?`)).toBe(`${hyd!.name} have not batted yet in this match.`);
  });
  it('says who is near a fifty when nobody is named', () => {
    for (const match of MATCHES) {
      const own = now(match.balls);
      const isIn = [...new Set(own.flatMap((b) => [b.striker, b.nonStriker]))].filter((name) => !own.some((b) => b.wicket?.batter === name));
      const answer = say(match, 'is anyone close to a half century');
      for (const name of isIn) {
        const runs = bat(own.filter((b) => b.striker === name));
        expect(answer).toContain(runs >= 50 ? `${name} has reached fifty already` : `${name} has ${runs} run${runs === 1 ? '' : 's'} and needs ${50 - runs} more for fifty`);
      }
      expect(namesIn(answer)).toEqual(isIn.toSorted());
    }
  });
  it('knows who is on a hat-trick: a wicket with each of his last two balls, and no run-out', () => {
    expect(say(played('single', { out: 'bowled' }, { out: 'lbw' }), 'is anyone on a hat-trick')).toMatch(/^Yes\. .+ took a wicket with each of the last two balls: /);
    expect(say(played({ out: 'bowled' }, { out: 'lbw' }, 'dot'), 'is anyone on a hat-trick')).toMatch(/^No\. /);
    expect(say(played({ out: 'bowled' }, { out: 'runout' }), 'Is the bowler on a hat trick?')).toMatch(/^No\. /);
    expect(say(played({ out: 'bowled' }), 'who is on a hat-trick')).toMatch(/^No\. /);
  });
  it('counts the bowlers, not the batters, in "who took wickets in the powerplay"', () => {
    for (const match of MATCHES) {
      const own = groups(overs(1, 6)(match.balls), (b) => b.bowler).filter((x) => wicket(x.own));
      expect(namesIn(say(match, 'who took wickets in the powerplay'))).toEqual(own.map((x) => x.name).toSorted());
    }
  });

  it('works out how many balls were dots', () => {
    const legal = chase.balls.filter((b) => b.legal);
    const dots = legal.filter((b) => b.batRuns === 0).length;
    expect(say(chase, 'What percentage of deliveries were dots?')).toBe(`${dots} of the ${legal.length} balls in the match so far were dot balls, ${Math.round((dots * 100) / legal.length)}%.`);
    const own = legal.filter((b) => b.bowler === taker.bowler);
    expect(say(chase, `dot ball percentage for ${bowler}`)).toContain(`${own.filter((b) => b.batRuns === 0).length} of the ${own.length} balls ${taker.bowler} has bowled were dot balls`);
  });
  it('knows how many overs the bowler of the moment has left', () => {
    expect(say(chase, 'how many overs has the current bowler got left')).toBe(say(chase, `how many overs does ${chase.balls.at(-1)!.bowler} have left`));
  });
  describe('two whole questions at once', () => {
    it.each([
      ['run rate and projected score', 'run rate', 'projected score'], ["What's the score? Who is batting?", 'score', 'who is batting'], ['top scorer, best economy', 'top scorer', 'best economy'], ['what is the target & who is bowling', 'target', 'who is bowling'],
      ['score kya hai aur kaun batting kar raha hai', 'score', 'who is batting'], [`how many runs did ${out} score and how many sixes did ${bowler} concede`, `${out} score`, `how many sixes has ${bowler} conceded`],
      [`how many wickets has ${bowler} taken and how many wides did he bowl`, `${bowler} wickets`, `how many wides did ${bowler} bowl`], ['how many extras in over 3 and what happened in over 5', 'how many extras in over 3', 'what happened in over 5'],
    ])('%s', (question, one, two) => {
      for (const match of [chase, early]) expect(say(match, question)).toBe(`${say(match, one)} ${say(match, two)}`);
    });
    it('answers three, and says the same thing only once', () => {
      expect(say(chase, 'who is batting and who is bowling and what is the score')).toBe(`${say(chase, 'who is batting')} ${say(chase, 'score')}`);
      expect(say(chase, 'fours, sixes and wickets')).toBe(`${say(chase, 'fours')} ${say(chase, 'sixes')} ${say(chase, 'wickets')}`);
    });
    it('answers one question about two players', () => {
      const [first, second] = chase.balls.filter((b) => b.wicket).map((b) => surname(b.wicket!.batter));
      expect(say(chase, `How did ${first} and ${second} both get out?`)).toBe(`${say(chase, `how did ${first} get out`)} ${say(chase, `how did ${second} get out`)}`);
    });
    it('answers four', () => {
      expect(say(chase, 'score and target and run rate and who is batting')).toBe(['score', 'target', 'run rate', 'who is batting'].map((one) => say(chase, one)).join(' '));
    });
    it('shows the balls behind both', () => {
      const behind = (question: string) => ballsBehind(withInnings(guessMeaning(question), chase.state), chase.balls, chase.state.innings);
      const both = behind('how many extras in over 3 and what happened in over 5');
      expect(both).toEqual(now(chase.balls).filter((b) => b.over === 4 || (b.over === 2 && b.extraType)));
    });
    // The end of these belongs to both halves, or one half is no question, so half an answer would be wrong.
    it.each([
      'how many wides and no balls in over 5', `how many dot balls and wides did ${bowler} bowl`, 'how many sixes in over 1 and over 3', `sixes by ${out} and ${now_}`, 'what is the score and who is the umpire', 'who won the toss and what is the score',
      `how many runs did ${out} score and who is his wife`, 'what is the score and tell me a joke', 'score and weather', 'score, target, run rate, overs and wickets', 'the score and how they feel',
    ])('refuses: %s', (question) => expect([REFUSAL, NOT_HELD]).toContain(say(chase, question)));
  });
  it('says plainly that the match is made up', () => {
    for (const question of ['is this a real match', 'are the players real', 'Is it fake?', 'is this match simulated']) expect(say(chase, question)).toMatch(/^This is not a real match\. The teams and the players are made up/);
  });
  it.each(['is he a real threat', `is ${now_} a real batsman`, `who is ${mum!.name}'s real captain`])('and does not say it of anything else: %s', (question) => expect(say(chase, question)).not.toMatch(/^This is not a real match/));
});

// "Second", "least" and "in the last match" were left out of the answer without a word about it.
describe('the second one, the one before the last, and the least', () => {
  const ends = (balls: BallEvent[]) => balls.filter((b) => b.overComplete);
  it.each(['how many runs in the second last over', 'runs in the penultimate over', 'what happened in the over before the last one', 'second last over mein kitne run bane', 'last but one over', 'who bowled the 2nd last over'])('%s', (question) => {
    for (const match of MATCHES) {
      const whole_ = ends(now(match.balls));
      const own = now(match.balls).filter((b) => b.over === whole_.at(-2)?.over);
      const answer = say(match, question);
      if (whole_.length < 2) expect(answer).toMatch(/^No over of this innings is complete yet\.$|^Only 1 over of this innings is complete so far\.$/);
      else expect(answer).toMatch(new RegExp(`^Over ${own[0]!.over + 1}, from ${own[0]!.bowler}, produced ${total(own)} runs? and ${many((b) => b.wicket !== null)(own)} wickets?\\.$`));
    }
  });
  it('counts one thing in it, and in the innings that is asked about', () => {
    for (const match of MATCHES.filter((m) => m.state.innings === 2 && m.balls.at(-1)!.innings === 2)) {
      const first = match.balls.filter((b) => b.innings === 1);
      const own = first.filter((b) => b.over === ends(first).at(-2)!.over);
      const found = say(match, 'how many sixes in the second last over of the first innings');
      expect(found).toContain(`in over ${own[0]!.over + 1} of the ${own[0]!.battingTeam} innings`);
      expect(Number(/(\d+) six/.exec(found)?.[1] ?? 0)).toBe(six(own));
    }
  });
  it.each(['what happened on the second last ball', 'who bowled the second last ball', 'second last ball pe kya hua'])('%s', (question) => {
    for (const match of MATCHES) {
      const b = now(match.balls).at(-2);
      if (b) expect(say(match, question)).toContain(`The second last ball, ${b.over}.${b.ball} of the ${b.battingTeam} innings, ${b.bowler} to ${b.striker}: `);
      else expect(say(match, question)).toBe('Only 1 ball has been bowled in this innings so far.');
    }
  });
  it.each(['when did the second last wicket fall', 'who was the second last man out', 'who got out second last'])('%s', (question) => {
    for (const match of MATCHES) {
      const fell = now(match.balls).filter((b) => b.wicket);
      const b = fell.at(-2);
      if (b) expect(say(match, question)).toContain(`${b.score.runs}/${b.score.wickets} at ball ${b.over}.${b.ball} when the second last wicket fell: ${b.wicket!.batter}, `);
      else expect(say(match, question)).toMatch(new RegExp(`^Only ${fell.length} wickets? ha(?:s|ve) fallen .* no second last wicket\\.$`));
    }
  });
  it.each<[string, number, (b: BallEvent) => boolean]>([
    ['who hit the first six', 0, (b) => b.batRuns === 6], ['who hit the third six', 2, (b) => b.batRuns === 6], ['when was the 2nd four hit', 1, (b) => b.batRuns === 4],
    ['who hit the last four', -1, (b) => b.batRuns === 4], ['who hit the second last six', -2, (b) => b.batRuns === 6], ['who hit the 21st boundary', 20, (b) => b.batRuns === 4 || b.batRuns === 6],
  ])('%s', (question, place, test) => {
    for (const match of MATCHES) {
      const hits = match.balls.filter(test);
      const b = hits.at(place);
      if (b) expect(say(match, question)).toContain(`hit by ${b.striker} off ${b.bowler} at ball ${b.over}.${b.ball} of the ${b.battingTeam} innings`);
      else expect(say(match, question)).toMatch(hits.length ? new RegExp(`^Only ${hits.length} \\w+ ha(?:s|ve) been hit\\.$`) : /^No (?:six|four|boundary) has been hit yet\.$/);
    }
  });
  it('reads "least" as the other end', () => {
    for (const match of MATCHES) {
      for (const question of ['least expensive bowler', 'which bowler is the least expensive']) expect(say(match, question)).toBe(say(match, 'who has the best economy'));
      expect(say(match, 'least economical bowler')).toBe(say(match, 'who has the worst economy'));
    }
  });
  it.each<[string, number]>([['how many runs did X give in his first over', 0], ['X ke pehle over mein kitne run gaye', 0], ['how did X\'s second over go', 1], ['runs off X\'s third over', 2], ['X\'s second last over', -2]])(
    'means the overs that bowler has bowled: %s', (question, place) => {
      for (const match of MATCHES) {
        for (const { name, own } of groups(match.balls, bowler)) {
          const spells = groups(own, over);
          const it_ = spells.at(place);
          const answer = say(match, question.replace('X', name));
          if (it_) expect(answer).toMatch(new RegExp(`^${name}'s [\\w ]+ over, over ${it_.own[0]!.over + 1} of the ${it_.own[0]!.battingTeam} innings, (?:has )?cost ${cost(it_.own)} runs?(?: so far)? and brought ${wicket(it_.own)} wickets?\\.$`));
          else expect(answer).toMatch(new RegExp(`^${name} has bowled in only ${spells.length} overs? so far\\.$`));
        }
      }
    });
  it.each(['how many runs did both teams score in the powerplay', 'powerplay score of both teams'])('%s', (question) => {
    for (const match of MATCHES) {
      const answer = say(match, question);
      for (const { name, own } of groups(match.balls, (b) => b.battingTeam)) expect(answer).toMatch(new RegExp(`There ha(?:s|ve) been ${total(own.filter((b) => b.over < 6)) || 'no'} runs? in overs? [\\d to]+ of the ${name} innings`));
    }
  });
  it('tells the first powerplay from the second', () => {
    for (const match of MATCHES.filter((m) => m.balls.at(-1)!.innings === 2 && now(m.balls).length > 40)) {
      const runs = (innings: number) => total(match.balls.filter((b) => b.innings === innings && b.over < 6));
      expect(say(match, 'runs in the first powerplay')).toContain(` were ${runs(1)}/`);
      expect(say(match, 'runs in the second powerplay')).toContain(` were ${runs(2)}/`);
    }
  });
  const late = MATCHES.find((m) => m.balls.at(-1)!.innings === 2 && now(m.balls).length > 100)!;
  it.each(['which was the second biggest over', 'second highest partnership', 'who has the second best economy', 'second fastest fifty', 'who hit the second most sixes', 'when was the second wide bowled', `how many wides did ${late.balls.at(-1)!.bowler} bowl in his second over`, `how many runs did ${late.balls.at(-1)!.striker} score in his first over`])(
    'refuses, and does not leave the word out: %s', (question) => expect([REFUSAL, NOT_HELD]).toContain(say(late, question)));

  const QUESTIONS = ['how many sixes', 'who is the top scorer', 'who has the best economy', 'how many wickets have fallen', 'kitne chhakke lage', 'sabse zyada run kisne banaye', 'who is batting and what is his strike rate',
    'who is bowling and how many wickets has he taken', 'how many runs in the powerplay', 'what was the score after 5 overs', 'biggest over', 'how many wides', `how many runs has ${late.balls.at(-1)!.striker} scored`, 'highest partnership', 'which team has hit more fours', 'who hit the last six'];
  const ELSEWHERE = ['yesterday', 'last year', 'in the last match', 'pichle match mein', 'in the tournament', 'this season', 'in 2024', 'in the final', 'in his career', 'in the ipl', 'against spinners', 'off the back foot', 'before the rain', 'on average', 'without the extras', 'if it rains'];
  it.each(QUESTIONS)('never answers about this match when asked about something else: %s', (question) => {
    expect([REFUSAL, NOT_HELD, STRANGER]).not.toContain(say(late, question));
    for (const words of ELSEWHERE) {
      expect(readByCode(`${question} ${words}?`)?.intent ?? 'unknown', words).toBe('unknown'); // refused, or left to the AI
      expect(readByCode(`${words}, ${question}?`)?.intent ?? 'unknown', words).toBe('unknown');
    }
  });
});

// "How many sixes do they need?" was answered with the sixes hit so far, and "how many wickets do they need?" with the runs.
describe('what is still needed, in sixes, in fours or in wickets', () => {
  const chases = MATCHES.filter(({ state }) => state.innings === 2 && state.legalBalls);
  const early = MATCHES.filter(({ state }) => state.innings === 1);
  const innings = (n: number) => ({ balls }: Match) => balls.filter((b) => b.innings === n);
  const runsToGet = (match: Match) => total(innings(1)(match)) + 1 - total(innings(2)(match));
  const hits = (runs: number, each: number) => { let n = 0; while (n * each < runs) n++; return n; };
  const outs = many((b) => b.wicket !== null);
  const s = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;
  const [mum, hyd] = TEAMS.map((t) => t.name);

  it.each([
    'how many sixes do they need to win', 'How many more sixes do they need?', 'how many sixes are needed', 'how many sixes to win', 'how many sixes would win it', 'how many sixes does Hyderabad need to win',
    'do they need a six now', 'how many sixes do they have to hit', 'how many sixes will it take to win', 'sixes needed', 'kitne chhakke chahiye', 'jeetne ke liye kitne chhakke chahiye', 'Hyderabad ko aur kitne chhakke chahiye',
  ])('in sixes: %s', (question) => {
    for (const match of chases) expect(say(match, question)).toBe(`${say(match, 'how many runs do they need')} It would take ${s(hits(runsToGet(match), 6), 'six', 'sixes')}.`);
    for (const match of early) expect(say(match, question)).toMatch(/^There is no target yet\./);
  });
  it('in fours, or in either', () => {
    for (const match of chases) {
      const [runs, sixes, fours] = [say(match, 'how many runs do they need'), hits(runsToGet(match), 6), hits(runsToGet(match), 4)];
      for (const question of ['how many fours do they need to win', 'kitne chauke chahiye']) expect(say(match, question)).toBe(`${runs} It would take ${s(fours, 'four', 'fours')}.`);
      for (const question of ['How many boundaries do they need?', 'boundaries required', 'how many fours and sixes do they need']) expect(say(match, question)).toBe(`${runs} It would take ${s(sixes, 'six', 'sixes')} or ${s(fours, 'four', 'fours')}.`);
    }
  });
  it.each(['how many wickets do Mumbai need to win', 'how many more wickets do they need', 'how many wickets are needed', 'how many wickets does the bowling team need', 'do they need wickets now',
    'how many wickets to win', 'how many wickets do Mumbai need to bowl Hyderabad out', 'how many wickets do Mumbai need in this innings', 'kitne wicket chahiye', 'Mumbai ko jeetne ke liye kitne wicket chahiye'])('in wickets: %s', (question) => {
    for (const match of chases) {
      const left = 10 - outs(innings(2)(match));
      expect(say(match, question)).toBe(`${mum} need ${s(left, 'more wicket', 'more wickets')} to bowl ${hyd} out, or to keep them below ${total(innings(1)(match))} for ${s(120 - legal(innings(2)(match)), 'more ball', 'more balls')}.`);
    }
    for (const match of early) expect(say(match, question)).toBe(`${hyd} need ${s(10 - outs(match.balls), 'more wicket', 'more wickets')} to bowl ${mum} out.`);
  });
  it('and says no when it cannot tell', () => {
    const match = chases.find((m) => legal(innings(2)(m)) > 60)!;
    const name = match.balls.at(-1)!.striker;
    for (const question of ['how many singles do they need to win', 'how many dot balls do they need', 'who needs a six', 'did they need a six off the last ball', `how many sixes does ${name} need to win`,
      'how many wickets did they need in the first innings', 'how many wickets do Mumbai need in the first innings', 'how many runs and wickets do they need']) expect(say(match, question)).toBe(REFUSAL);
  });
  it('and leaves the questions beside it alone', () => {
    for (const match of [...chases, ...early]) for (const question of ['how many runs do they need', 'required rate after that wicket', 'what do they need per over', 'runs needed with those wickets left']) {
      expect(say(match, question)).toBe(say(match, 'target'));
    }
  });
});

// One word more changes the question, so none of these may be answered with something close by.
describe('still refuses', () => {
  const match = MATCHES.find((m) => m.state.innings === 2 && m.state.legalBalls > 60)!;
  const name = match.balls.at(-1)!.striker;
  it.each([
    'Which bowler has hit the most sixes in the tournament?', 'who hit the highest six', 'who hit the biggest six', 'Who has hit the most sixes in his career?', 'most sixes in one over by a left hander',
    'Who will hit the most sixes?', 'Who should have bowled the last over?', 'how many overs had fewer than 5 runs', 'who scored under 10', 'Who has the most fans?', 'which umpire has given the most wides',
    'who has the most sixes and the fewest dots', 'how many times did the crowd cheer', 'Who has the most money?', 'did anyone hit a hat-trick of sixes yesterday', 'what was the score at 45.3 overs in the last match',
    `Is ${name} tired?`, `is ${name} married`, `has ${name} ever hit six sixes in an over`, `how many hundreds has ${name} hit in his career`, 'what was the turning point', 'was the last wicket out or not out by drs',
    'Who bowled the fastest ball?', 'How many dropped catches?', 'Who won the toss and chose to bat?', 'what is the net run rate',
  ])('%s', (question) => expect([REFUSAL, NOT_HELD, STRANGER]).toContain(say(match, question)));
});

it('shows the balls behind the new answers, and they add up', () => {
  const match = MATCHES.find((m) => m.state.innings === 2 && m.state.legalBalls > 60)!;
  const { balls, state } = match;
  const behind = (question: string) => ballsBehind(withInnings(guessMeaning(question), state), balls, state.innings);
  expect(behind('who has hit a six').every((b) => b.batRuns === 6)).toBe(true);
  expect(behind('who has hit a six')).toHaveLength(six(balls));
  expect(behind('How many overs had a six?')).toHaveLength(six(balls));
  expect(behind('what happened at 2.3')).toHaveLength(1);
  expect(behind('runs in the last 12 balls').filter((b) => b.legal)).toHaveLength(12);
  expect(total(behind('compare the powerplays'))).toBe(total(balls.filter((b) => b.over < 6)));
  expect(behind('what can you do')).toEqual([]);
});

describe('what is left in a part of the match', () => {
  it.each(['How many balls are left in this over?', 'balls remaining in the over', 'how many more balls in this over', 'how many balls left in the current over', 'is over mein kitni ball bachi hai', 'is over mein kitne ball baki hai'])('%s', (question) => {
    for (const match of MATCHES) {
      const last = match.balls.at(-1)!;
      const bowled = legal(match.balls.filter((b) => over(b) === over(last)));
      const answer = say(match, question);
      if (match.state.innings !== last.innings) expect(answer).toBe('That innings has not started yet.');
      else if (bowled === 6) expect(answer).toBe(`No ball is left in over ${last.over + 1} of the ${last.battingTeam} innings. The next over is about to start.`);
      else expect(answer).toBe(`${6 - bowled} ball${bowled === 5 ? ' is' : 's are'} left in over ${last.over + 1} of the ${last.battingTeam} innings.`);
    }
  });
  it.each(['How many wickets were left after 10 overs?', 'how many wickets did they have in hand after 10 overs', '10 over ke baad kitne wicket bache the'])('%s', (question) => {
    for (const match of MATCHES.filter((m) => m.state.innings === m.balls.at(-1)!.innings)) {
      const own = overs(1, 10)(match.balls);
      const [end, lost] = [own.at(-1)!, own.filter((b) => b.wicket).length];
      const answer = say(match, question);
      if (legal(own) === 60) expect(answer).toBe(`${end.battingTeam} had ${10 - lost} wicket${lost === 9 ? '' : 's'} left after 10 overs, at ${total(own)}/${lost}.`);
      else expect(answer).toBe(`${end.battingTeam} have not batted 10 overs yet. They have ${10 - lost} wicket${lost === 9 ? '' : 's'} left now.`);
    }
  });
  const match = MATCHES.find((m) => m.state.innings === 2 && m.state.legalBalls > 60)!;
  it.each(['how many overs are left in the powerplay', 'how many overs left in the powerplay', 'powerplay mein kitne over bache hai'])('%s', (question) => expect(say(match, question)).toMatch(/^The powerplay is over\./));
  it('reads "how many more overs" of the bowler as the overs he has left', () => {
    expect(say(match, 'how many more overs can the current bowler bowl')).toBe(say(match, 'how many overs does the current bowler have left'));
  });
  // What has happened there is no answer to what is left, needed or possible.
  it.each([
    'how many balls were left after the powerplay', 'how many balls were left when the third wicket fell', 'how many runs were left after 10 overs', 'runs to win after 5 overs', 'what was the target after 5 overs',
    'what was the required rate when the third wicket fell', 'how many runs can they score in the last 5 overs', 'how many runs can they get in this over', 'can they get 10 runs in this over', 'how many more wickets in this over',
    'how many wickets does the current bowler need for five', 'how many wickets were left in the first innings', 'how many more runs can they score in the powerplay', 'how many runs should come in this over',
  ])('refuses: %s', (question) => expect([REFUSAL, NOT_HELD]).toContain(say(match, question)));
  it.each([
    ['how many runs in this over', / in over \d+ of the /], ['how many wickets fell after 10 overs', /wickets? fell in overs 1 to 10/], ['what was the score when the third wicket fell', /when the third wicket fell/],
    ['how many balls are left', / left in this innings\.$/], ['how many wickets are left', / in hand, having lost /], ['how many overs are left in this innings', /overs are left in this innings/],
    ['can you tell me the score after 5 overs', /after 5 overs/], ['how many wickets has the current bowler taken', /has (?:not )?taken/],
  ])('still answers: %s', (question, answer) => expect(say(match, question)).toMatch(answer));
});

it.each(['How many dot balls has X played?', 'how many dots did X face'])('counts the dot balls of the batter named, not of the match: %s', (question) => {
  for (const match of MATCHES) {
    for (const { name, own } of groups(match.balls, batter)) expect(say(match, question.replace('X', name))).toMatch(new RegExp(`^${name} has faced ${dot(own) || 'no'} dot balls?\\b`));
  }
});
