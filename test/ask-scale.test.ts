import { describe, expect, it } from 'vitest';
import { answerFrom, guessMeaning, NOT_HELD, REFUSAL, STRANGER } from '../src/ask.js';
import { nextBall } from '../src/play.js';
import { newMatch, type BallEvent, type MatchState } from '../src/scoring.js';
import { TEAMS } from '../src/teams.js';

// Ask is put to thousands of questions over whole random matches, stopped at many points, and every answer is compared
// with a count made here by the plainest loops, which share no code with the app. No AI is used.
interface Seen { state: MatchState; all: BallEvent[]; now: BallEvent[]; batting: string; player: string; bowler: string; over: number }
type Expected = (string | RegExp)[];

const total = (balls: BallEvent[], of: (b: BallEvent) => number) => { let n = 0; for (const b of balls) n += of(b); return n; };
const count = (balls: BallEvent[], when: (b: BallEvent) => boolean) => balls.filter(when).length;
/** "1 run", "2 runs", and "0 runs" or "no runs", but never the end of a longer number. */
const amount = (n: number, single: string, plural = `${single}s`) => new RegExp(n === 1 ? `\\b1 ${single}\\b` : n === 0 ? `\\b(?:0|no) (?:${plural}|${single})\\b` : `\\b${n} ${plural}\\b`, 'i');
const oversOf = (balls: number) => `${Math.floor(balls / 6)}.${balls % 6}`;
const conceded = (b: BallEvent) => b.batRuns + (b.extraType === 'wide' || b.extraType === 'noball' ? b.extraRuns : 0);
/** Everyone level at the top of a count, and that count. */
function leaders(balls: BallEvent[], who: (b: BallEvent) => string, of: (b: BallEvent) => number): Expected {
  const sums = new Map<string, number>();
  for (const b of balls) sums.set(who(b), (sums.get(who(b)) ?? 0) + of(b));
  const most = Math.max(...sums.values());
  return most ? [...[...sums].filter(([, n]) => n === most).map(([name]) => name), String(most)] : [];
}

const QUESTIONS: [string[], (m: Seen) => Expected][] = [
  [['What is the score?', 'score kya hai', 'स्कोर क्या है', 'స్కోరు ఎంత', 'scroe'], (m) => [`${m.batting} are ${total(m.now, (b) => b.totalRuns)}/${count(m.now, (b) => b.wicket !== null)}`]],
  [['Who is the top scorer?', 'sabse zyada run kisne banaye'], (m) => leaders(m.all, (b) => b.striker, (b) => b.batRuns)],
  [['How many runs are needed?', 'kitne run chahiye'], (m) => (m.state.target
    ? [amount(m.state.target - total(m.now, (b) => b.totalRuns), 'run'), amount(120 - count(m.now, (b) => b.legal), 'ball')] : ['no target yet'])],
  [['How many wickets have fallen?', 'kitne wicket gire', 'how mnay wikets have fallen'], (m) => [m.batting, amount(count(m.now, (b) => b.wicket !== null), 'wicket')]],
  [['How many sixes have been hit?', 'kitne chhakke lage'], (m) => [amount(count(m.all, (b) => b.batRuns === 6), 'six', 'sixes')]],
  [['How many boundaries?'], (m) => [amount(count(m.all, (b) => b.batRuns >= 4), 'boundary', 'boundaries')]],
  [['How many dot balls?'], (m) => [amount(count(m.all, (b) => b.legal && b.batRuns === 0), 'dot ball')]],
  [['How many extras?'], (m) => [amount(total(m.all, (b) => b.extraRuns), 'extra')]],
  [['How many overs are left?'], (m) => [oversOf(120 - count(m.now, (b) => b.legal))]],
  [['What is the current partnership?', 'partnership'], (m) => {
    const stand = m.now.slice(m.now.findLastIndex((b) => b.wicket !== null) + 1);
    return [amount(total(stand, (b) => b.totalRuns), 'run'), amount(count(stand, (b) => b.extraType !== 'wide'), 'ball')];
  }],
  [['How many runs has PLAYER scored?', 'PLAYER ka score', 'tell me about PLAYER'], (m) => {
    const faced = m.all.filter((b) => b.striker === m.player);
    return [m.player, amount(total(faced, (b) => b.batRuns), 'run'), amount(count(faced, (b) => b.extraType !== 'wide'), 'ball')];
  }],
  [['How many wickets has BOWLER taken?', "BOWLER's economy"], (m) => {
    const bowled = m.all.filter((b) => b.bowler === m.bowler);
    return [m.bowler, amount(count(bowled, (b) => b.wicket !== null && b.wicket.kind !== 'runout'), 'wicket'), amount(total(bowled, conceded), 'run'), oversOf(count(bowled, (b) => b.legal))];
  }],
  [['How did PLAYER get out?', 'who took the wicket of PLAYER'], (m) => {
    const out = m.all.find((b) => b.wicket?.batter === m.player);
    return out ? [m.player, out.wicket!.kind === 'runout' ? 'run out' : out.bowler, out.wicket!.fielder ?? ''] : [m.player, /not out|not batted/];
  }],
  [['How many runs in over NUMBER?', 'over NUMBER mein kitne run bane'], (m) => {
    const over = m.now.filter((b) => b.over === m.over - 1);
    return over.length ? [amount(total(over, (b) => b.totalRuns), 'run')] : [/not been bowled/];
  }],
  [['Who has conceded the most runs?'], (m) => leaders(m.all, (b) => b.bowler, conceded)],
  [['Who has bowled the most dot balls?'], (m) => leaders(m.all, (b) => b.bowler, (b) => (b.legal && b.batRuns === 0 ? 1 : 0))],
  [['Who has faced the most balls?'], (m) => leaders(m.all, (b) => b.striker, (b) => (b.extraType !== 'wide' ? 1 : 0))],
];
const SAID: ((q: string) => string)[] = [(q) => q, (q) => q.toUpperCase(), (q) => `bro ${q}`, (q) => `${q} please`, (q) => `can you tell me ${q}`];

/** Plays one whole random match and stops now and then, also on the first ball and around the innings break. */
function* stops(seed: number): Generator<Seen> {
  let state = newMatch(TEAMS, 20);
  const all: BallEvent[] = [];
  const pick = <T>(list: T[]) => list[(seed * 13 + all.length) % list.length]!;
  for (;;) {
    const { event, next } = nextBall(state, 'demo', `scale-${seed}`);
    all.push(event);
    state = next;
    if (event.matchComplete) return;
    if (all.length > 1 && !event.inningsComplete && all.length % 17 !== seed % 17) continue;
    const now = all.filter((b) => b.innings === state.innings);
    yield {
      state, all, now, batting: state.teams[state.innings - 1]!.name, over: 1 + (seed + all.length) % 20,
      player: pick([...new Set(all.map((b) => b.striker))]), bowler: pick([...new Set(all.map((b) => b.bowler))]),
    };
  }
}

describe('Ask over many whole matches', () => {
  it('agrees with a separate count every time', () => {
    let asked = 0;
    const wrong: string[] = [];
    for (let seed = 0; seed < 20; seed++) for (const seen of stops(seed)) for (const [forms, expected] of QUESTIONS) for (const form of forms) for (const say of SAID) {
      const question = say(form.replace('PLAYER', seen.player).replace('BOWLER', seen.bowler).replace('NUMBER', String(seen.over)));
      const answer = answerFrom(guessMeaning(question), seen.state, seen.all);
      asked++;
      if (!expected(seen).every((part) => (typeof part === 'string' ? answer.includes(part) : part.test(answer)))) wrong.push(`${question} => ${answer}`);
    }
    expect(wrong.slice(0, 10)).toEqual([]);
    expect(asked).toBeGreaterThan(20_000);
  }, 30_000);

  it('never gives a figure for a player who is not in the match', () => {
    const [seen] = [...stops(1)].slice(-1) as [Seen];
    const strangers = 'Kohli Dhoni Rohit Bumrah Gill Pant Jadeja Ashwin Siraj Pandya Tendulkar Smith Starc Head Root Stokes Wood Cook Boult Babar Shaheen Rabada Warne Gayle Mandhana Shafali'.split(' ');
    const forms = ['X runs', "X's score", 'X wickets', 'How many runs has X scored?', 'how did X get out', 'is X out', 'X sixes', 'X strike rate', 'did X take a catch', 'who dismissed X', 'X ne kitne run banaye'];
    for (const name of strangers) for (const form of forms) {
      const question = form.replace('X', name);
      expect([REFUSAL, NOT_HELD, STRANGER], question).toContain(answerFrom(guessMeaning(question), seen.state, seen.all));
    }
  });
});

describe('slips of the thumb', () => {
  const [seen] = [...stops(2)].slice(-1) as [Seen];
  const reply = (question: string) => answerFrom(guessMeaning(question), seen.state, seen.all);
  it.each([
    ['how mnay wikets have falen', 'how many wickets have fallen'], ['who has the most boundries', 'who has the most boundaries'], ['wat is d scoer', 'what is the score'],
    ['how many sixs have been hit', 'how many sixes have been hit'], ['current partnrship', 'current partnership'], ['runs in ovr 3', 'runs in over 3'],
    ['who is the best bowlr', 'who is the best bowler'], ['how many oevrs are left', 'how many overs are left'], ['run rat', 'run rate'], ['last 3overs runs', 'last 3 overs runs'],
  ])('%s', (typed, meant) => { expect(reply(typed)).toBe(reply(meant)); expect(reply(typed)).not.toBe(REFUSAL); });
});
