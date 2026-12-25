import { describe, expect, it } from 'vitest';
import { lookAhead } from '../src/commentary.js';
import { applyBall, buildScorecard, newMatch, type BallEvent, type Delivery } from '../src/scoring.js';
import { milestones, situations } from '../src/situation.js';
import { TEAMS } from '../src/teams.js';

const d = (over: Partial<Delivery> = {}): Delivery => ({ batRuns: 0, extraType: null, extraRuns: 0, wicket: null, ...over });
const wide = d({ extraType: 'wide', extraRuns: 1 });
const out = d({ wicket: { kind: 'bowled', fielder: null } });
const times = (n: number, x: Delivery) => Array.from({ length: n }, () => x);
function play(deliveries: Delivery[]) {
  let state = newMatch(TEAMS, 20);
  const events: BallEvent[] = [];
  for (const delivery of deliveries) {
    const { event, next } = applyBall(state, 'demo', delivery);
    events.push(event);
    state = next;
  }
  return { events };
}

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

describe('the match situation after a ball', () => {
  /** Whole matches, each cut at its end. */
  const matches = Array.from({ length: 30 }, (_, i) => {
    const balls = lookAhead(newMatch(TEAMS, 20), `situation-${i}`, 'demo', 300);
    return balls.slice(0, balls.findIndex((b) => b.matchComplete) + 1);
  });
  const ofBatter = (balls: BallEvent[], name: string) => buildScorecard(balls).batting.find((b) => b.name.endsWith(` ${name}`))!;

  it('says only figures that a separate scorecard gives', () => {
    const checked = { need: 0, gone: 0, batter: 0, wickets: 0, stand: 0, score: 0, rate: 0, asked: 0, hits: 0, extras: 0, bowler: 0, bowling: 0, start: 0 };
    for (const balls of matches) {
      const said = situations(balls, 20);
      for (const [i, b] of balls.entries()) {
        const text = said.get(b.seq) ?? '';
        const innings = balls.slice(0, i + 1).filter((x) => x.innings === b.innings);
        const need = /need (\d+) from (\d+) ball/.exec(text);
        if (need) {
          checked.need++;
          expect([Number(need[1]), Number(need[2])], text).toEqual([b.score.target! - b.score.runs, 120 - innings.filter((x) => x.legal).length]);
        }
        const gone = /^(\S+) goes for (\d+) off (\d+) balls?, and the \S+ are (\d+) for (\d+)\.$/.exec(text);
        const oneOrNone = /^(\S+) goes (without scoring|for just 1), and/.exec(text);
        if (oneOrNone) expect(ofBatter(innings, oneOrNone[1]!).runs, text).toBe(oneOrNone[2] === 'for just 1' ? 1 : 0);
        if (gone) {
          checked.gone++;
          const card = ofBatter(innings, gone[1]!);
          expect(gone.slice(2).map(Number), text).toEqual([card.runs, card.balls, b.score.runs, b.score.wickets]);
        }
        const batter = /^(\S+) (?:has|moves on to) (\d+) from (\d+) balls?\.$/.exec(text);
        if (batter) {
          checked.batter++;
          const card = ofBatter(innings, batter[1]!);
          expect(batter.slice(2).map(Number), text).toEqual([card.runs, card.balls]);
        }
        const wickets = /^That is (\d) wickets for (\S+), /.exec(text);
        if (wickets) {
          checked.wickets++;
          expect(buildScorecard(innings).bowling.find((x) => x.name.endsWith(` ${wickets[2]}`))!.wickets, text).toBe(Number(wickets[1]));
        }
        const score = /(?:are|makes it) (\d+) (?:for (\d+)|without loss)\.$/.exec(text);
        if (score) {
          checked.score++;
          expect([Number(score[1]), Number(score[2] ?? 0)], text).toEqual([b.score.runs, b.score.wickets]);
        }
        const legal = innings.filter((x) => x.legal).length;
        const rate = /(?:going at|run rate is) ([\d.]+?)(?: an over)?\.$/.exec(text);
        if (rate) {
          checked.rate++;
          expect(Math.abs(Number(rate[1]) - b.score.runRate), text).toBeLessThan(0.06);
        }
        const asked = /^(?:They need|The rate they need is) ([\d]+\.\d)/.exec(text);
        if (asked) {
          checked.asked++;
          expect(Math.abs(Number(asked[1]) - (b.score.target! - b.score.runs) / ((120 - legal) / 6)), text).toBeLessThan(0.06);
        }
        const hits = /^That is the (\w+) (six|four) for (\S+)\.$/.exec(text);
        if (hits) {
          checked.hits++;
          const card = ofBatter(innings, hits[3]!);
          expect(['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'][hits[2] === 'six' ? card.sixes : card.fours], text).toBe(hits[1]);
        }
        const extras = /^That is (\d+) extras/.exec(text);
        if (extras) {
          checked.extras++;
          expect(buildScorecard(innings).extras, text).toBe(Number(extras[1]));
        }
        const start = /^(\S+) is (?:up and running|off the mark)\.$/.exec(text);
        if (start) {
          checked.start++;
          expect(ofBatter(innings, start[1]!).runs, text).toBe(b.batRuns);
        }
        const figures = /^(\S+) has (\d+) wickets? for (\d+) runs?\.$/.exec(text);
        if (figures) {
          checked.bowler++;
          expect(buildScorecard(innings).bowling.find((x) => x.name.endsWith(` ${figures[1]}`)), text).toMatchObject({ wickets: Number(figures[2]), runs: Number(figures[3]) });
        }
        const bowling = /(\d+) (?:from|in) (\d+) balls(?: by \S+)?\.$/.exec(/^Only|tight|gone for/.test(text) ? text : '');
        if (bowling) {
          checked.bowling++;
          const card = buildScorecard(innings).bowling.find((x) => x.name === b.bowler)!;
          expect(bowling.slice(1).map(Number), text).toEqual([card.runs, innings.filter((x) => x.bowler === b.bowler && x.legal).length]);
        }
        const stand = /^These two have put on (\d+) from (\d+) balls\.$/.exec(text);
        if (stand) {
          checked.stand++;
          const pair = innings.slice(innings.findLastIndex((x) => x.wicket) + 1);
          expect(stand.slice(1).map(Number), text).toEqual([pair.reduce((n, x) => n + x.totalRuns, 0), pair.filter((x) => x.extraType !== 'wide').length]);
        }
      }
    }
    for (const [kind, n] of Object.entries(checked)) expect(n, kind).toBeGreaterThan(20);
  });

  it('speaks on every wicket, on nearly every boundary, and on about three balls in four', () => {
    const balls = matches.flat();
    const said = new Map(matches.flatMap((m, i) => [...situations(m, 20)].map(([seq, text]) => [`${i}.${seq}`, text] as const)));
    const share = (when: (b: BallEvent) => boolean) => {
      const of = matches.flatMap((m, i) => m.filter((b) => when(b) && !b.matchComplete).map((b) => said.has(`${i}.${b.seq}`)));
      return of.filter(Boolean).length / of.length;
    };
    expect(share((b) => b.wicket !== null)).toBe(1);
    expect(share((b) => b.batRuns >= 4)).toBeGreaterThan(0.95);
    expect(said.size / balls.length).toBeGreaterThan(0.7);
    expect(said.size / balls.length).toBeLessThan(0.85);
    expect([...said.values()].filter((text) => /undefined|NaN|null| -\d|\b0 balls|\b1 balls|\b1 runs|\b1 wickets/.test(text))).toEqual([]);
  });

  it('never uses one kind of sentence twice within three balls', () => {
    const shape = (text: string) => text.replace(/\d[\d.]*/g, '#').replace(/^\S+ (?=has|is|goes|moves)/, '');
    for (const balls of matches) {
      const said = situations(balls, 20);
      balls.forEach((b, i) => {
        if (b.wicket || !said.has(b.seq)) return; // a wicket always has its own
        const near = balls.slice(Math.max(0, i - 3), i).filter((x) => x.innings === b.innings && said.has(x.seq)).map((x) => shape(said.get(x.seq)!));
        expect(near, said.get(b.seq)).not.toContain(shape(said.get(b.seq)!));
      });
    }
  });

  it('leaves out the rate they need when the chase is easy', () => {
    const rates = matches.flatMap((m) => [...situations(m, 20).values()]).flatMap((text) => /^(?:They need|The rate they need is) (\d+\.\d)/.exec(text)?.[1] ?? []).map(Number);
    expect(rates.length).toBeGreaterThan(20);
    expect(Math.min(...rates)).toBeGreaterThanOrEqual(5);
  });

  it('reads the same worked out from one innings alone, as the server does', () => {
    const [balls] = matches as [BallEvent[]];
    const chase = balls.filter((b) => b.innings === 2);
    const whole = situations(balls, 20);
    expect([...situations(chase, 20)]).toEqual([...whole].filter(([seq]) => seq >= chase[0]!.seq));
  });

  it('never knows what came later, so a rewound match reads the same', () => {
    const [balls] = matches as [BallEvent[]];
    const whole = situations(balls, 20);
    for (const upto of [1, 40, 119, 150]) for (const [seq, text] of situations(balls.slice(0, upto), 20)) expect(text).toBe(whole.get(seq));
  });
});
