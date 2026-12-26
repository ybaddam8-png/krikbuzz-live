import { describe, expect, it } from 'vitest';
import { answerFrom } from '../src/answer.js';
import { NOT_HELD, REFUSAL, STRANGER } from '../src/meaning.js';
import { guessMeaning } from '../src/read.js';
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
  // From 110 fresh questions put to the live site on 25 Dec: the first two were answered wrongly, and the rest refused.
  [['how many runs did BOWLER give in his last over', "how was BOWLER's last over", 'BOWLER ne apne last over me kitne run diye', 'how many runs has BOWLER conceded in his last over'], (m) => {
    const bowled = m.all.filter((b) => b.bowler === m.bowler);
    const last = bowled.at(-1)!;
    const own = bowled.filter((b) => b.innings === last.innings && b.over === last.over);
    return [m.bowler, amount(total(own, conceded), 'run'), `over ${last.over + 1} of the ${last.battingTeam} innings`, amount(count(own, (b) => b.wicket !== null && b.wicket.kind !== 'runout'), 'wicket')];
  }],
  [['Is PLAYER close to fifty?', 'how many more runs does PLAYER need for his fifty', 'PLAYER ko fifty ke liye kitne run chahiye'], (m) => {
    const runs = total(m.all.filter((b) => b.striker === m.player), (b) => b.batRuns);
    return [m.player, runs < 50 ? new RegExp(`\\b${50 - runs} (?:more|short)\\b`) : 'already', new RegExp(`\\b${runs}\\b`)];
  }],
  [['how far is PLAYER from a century'], (m) => [m.player, new RegExp(`\\b${100 - total(m.all.filter((b) => b.striker === m.player), (b) => b.batRuns)} (?:more|short)\\b|already`)]],
  [['What was the cheapest over?', 'which over had the fewest runs', 'cheapest over'], (m) => {
    const whole = m.all.filter((b) => b.overComplete).map((end) => m.all.filter((b) => b.innings === end.innings && b.over === end.over));
    return whole.length ? [amount(Math.min(...whole.map((over) => total(over, (b) => b.totalRuns))), 'run')] : ['No whole over'];
  }],
  [['is there a maiden over', 'has there been a maiden', 'any maiden overs?'], (m) => {
    const n = m.all.filter((b) => b.overComplete && !total(m.all.filter((x) => x.innings === b.innings && x.over === b.over), conceded)).length;
    return [n ? amount(n, 'maiden over') : 'No maiden over'];
  }],
  ...([['runout', 'run out', ['Any run outs?', 'how many run outs', 'was anyone run out']], ['bowled', 'bowled', ['How many were bowled?', 'who has been bowled']],
    ['lbw', 'lbw', ['Did anyone get lbw?', 'any lbws']], ['caught', 'caught', ['Who took a catch?', 'who took the catches', 'how many were caught', 'how many caught']],
    ['stumped', 'stumped', ['any stumpings?', 'was anybody stumped']]] as const).map(([kind, word, forms]): (typeof QUESTIONS)[number] => [[...forms], (m) => {
    const out = m.all.filter((b) => b.wicket?.kind === kind);
    return out.length ? [amount(out.length, 'batter'), word, ...out.flatMap((b) => [b.wicket!.batter, b.wicket!.fielder ?? b.bowler])] : [new RegExp(`Nobody has been (?:out )?${word}`)];
  }]),
  [['Any fifties in this match?', 'how many fifties', 'who has scored a half century'], (m) => {
    const reached = [...new Set(m.all.map((b) => b.striker))].filter((name) => total(m.all.filter((b) => b.striker === name), (b) => b.batRuns) >= 50);
    return reached.length ? reached : ['Nobody has reached 50'];
  }],
  [['how was PLAYER dismissed and who caught it', 'how did PLAYER get out and who took the wicket'], (m) => {
    const out = m.all.find((b) => b.wicket?.batter === m.player);
    return out ? [m.player, out.wicket!.kind === 'runout' ? 'run out' : out.bowler, out.wicket!.fielder ?? ''] : [m.player, /not out|not batted/];
  }],
  [['Did they lose a wicket in the first over?', 'any wickets in the first over'], (m) => {
    const n = count(m.now, (b) => b.over === 0 && b.wicket !== null);
    return m.now.length ? [n ? amount(n, 'wicket') : /no wickets?/i, 'over 1 of'] : [/not/];
  }],
  [['how many runs from fours only', 'runs in fours'], (m) => { const n = count(m.all, (b) => b.batRuns === 4); return [amount(n, 'four'), ...(n ? [amount(4 * n, 'run')] : [])]; }],
  [['how many runs came from sixes', 'runs from sixes'], (m) => { const n = count(m.all, (b) => b.batRuns === 6); return [amount(n, 'six', 'sixes'), ...(n ? [amount(6 * n, 'run')] : [])]; }],
  [['how many runs has PLAYER made in fours'], (m) => [m.player, amount(count(m.all, (b) => b.striker === m.player && b.batRuns === 4), 'four')]],
  [['top 3 batters', 'who are the top three run scorers'], (m) => {
    const runs = [...new Set(m.all.map((b) => b.striker))].map((name) => total(m.all.filter((b) => b.striker === name), (b) => b.batRuns)).toSorted((x, y) => y - x).slice(0, 3);
    return [new RegExp(runs.map((n) => `\\b${n} off \\d+\\b`).join('.*'))];
  }],
  [['top 3 bowlers', 'who are the top three wicket takers'], (m) => {
    const best = [...new Set(m.all.map((b) => b.bowler))].map((name) => m.all.filter((b) => b.bowler === name))
      .map((own) => [count(own, (b) => b.wicket !== null && b.wicket.kind !== 'runout'), total(own, conceded)] as const).toSorted((x, y) => y[0] - x[0] || x[1] - y[1]).slice(0, 3);
    return [new RegExp(best.map(([wickets, runs]) => `\\b${wickets} for ${runs}\\b`).join('.*'))];
  }],
  [['who is the second highest scorer'], (m) => {
    const runs = [...new Set(m.all.map((b) => b.striker))].map((name) => total(m.all.filter((b) => b.striker === name), (b) => b.batRuns)).toSorted((x, y) => y - x).slice(0, 2);
    return [new RegExp(runs.map((n) => `\\b${n} off \\d+\\b`).join('.*'))];
  }],
  [['who did BOWLER get out', 'who was dismissed by BOWLER', 'BOWLER ne kisko out kiya'], (m) => {
    const out = m.all.filter((b) => b.bowler === m.bowler && b.wicket !== null && b.wicket.kind !== 'runout');
    return [m.bowler, ...(out.length ? [amount(out.length, 'wicket'), ...out.map((b) => b.wicket!.batter)] : ['not taken a wicket'])];
  }],
  // "Who was caught by Rao" was answered with what Rao had scored.
  [['who was caught by BOWLER', 'who did BOWLER catch', 'BOWLER ne kisko catch kiya', 'how many catches has BOWLER taken'], (m) => {
    const out = m.all.filter((b) => b.wicket?.kind === 'caught' && b.wicket.fielder === m.bowler);
    return [`${m.bowler} has taken`, amount(out.length, 'catch', 'catches'), ...out.map((b) => b.wicket!.batter)];
  }],
  [['who was stumped by Reddy', 'who did Reddy stump'], (m) => {
    const out = m.all.filter((b) => b.wicket?.kind === 'stumped' && b.wicket.fielder === 'Arjun Reddy');
    return ['Arjun Reddy has made', amount(out.length, 'stumping'), ...out.map((b) => b.wicket!.batter)];
  }],
  [['who was run out by BOWLER'], (m) => {
    const out = m.all.filter((b) => b.wicket?.kind === 'runout' && b.wicket.fielder === m.bowler);
    return [`${m.bowler} has made`, amount(out.length, 'run-out'), ...out.map((b) => b.wicket!.batter)];
  }],
  [['longest partnership', 'which was the longest partnership'], (m) => {
    const lengths = [1, 2].flatMap((innings) => {
      const own = m.all.filter((b) => b.innings === innings);
      const stands = [0];
      for (const b of own) { if (b.extraType !== 'wide') stands[stands.length - 1]!++; if (b.wicket) stands.push(0); }
      return stands;
    });
    return ['longest partnership', amount(Math.max(...lengths), 'ball')];
  }],
  [['how many balls since the last wicket', 'balls since the last wicket'], (m) => {
    const at = m.all.findLastIndex((b) => b.wicket !== null);
    return at < 0 ? ['No wicket has fallen'] : [m.all[at]!.wicket!.batter, new RegExp(`\\b(${count(m.all.slice(at + 1), (b) => b.legal) || 'No'}) legal balls? ha(s|ve) been bowled since`)];
  }],
  [['RR?', 'current RR', 'CRR'], (m) => {
    const legal = count(m.now, (b) => b.legal);
    return [`${m.batting} are scoring at ${(legal ? (total(m.now, (b) => b.totalRuns) * 6) / legal : 0).toFixed(2)}`];
  }],
  [["what's the equation", 'RRR?'], (m) => (m.state.target ? [amount(m.state.target - total(m.now, (b) => b.totalRuns), 'run'), 'required rate'] : ['no target yet'])],
  [['cheapest over in the first innings', 'which over in the first innings had the fewest runs'], (m) => {
    const first = m.all.filter((b) => b.innings === 1);
    const whole = first.filter((b) => b.overComplete).map((end) => first.filter((b) => b.over === end.over));
    return whole.length ? [amount(Math.min(...whole.map((over) => total(over, (b) => b.totalRuns))), 'run'), `of the ${m.state.teams[0].name} innings`] : ['No whole over'];
  }],
  [['how many not outs', 'how many are not out'], (m) => [m.state.striker, m.state.nonStriker].map((i) => m.state.teams[m.state.innings - 1]!.players[i]!)],
  [['what was the first ball', 'what happened on the first ball of the match'], (m) => [`The first ball of the match was`, `${m.all[0]!.bowler} to ${m.all[0]!.striker}`, m.all[0]!.wicket ? 'was out' : amount(m.all[0]!.totalRuns, 'run')]],
  [['how many overs were bowled'], (m) => [`after ${oversOf(count(m.now, (b) => b.legal))} overs`]],
  [['was that a six', 'is it a wicket'], (m) => [`The last ball was ${m.all.at(-1)!.over}.${m.all.at(-1)!.ball}`]],
  [['who bowled the cheapest over'], (m) => (m.all.some((b) => b.overComplete) ? ['The cheapest over'] : ['No whole over'])],
  [['kya PLAYER out hai', 'has PLAYER got a fifty'], (m) => [m.player]],
  [['How many overs can BOWLER still bowl?'], (m) => {
    const left = 24 - count(m.all, (b) => b.bowler === m.bowler && b.legal);
    return [m.bowler, m.state.innings === 2 && m.all.some((b) => b.innings === 1 && b.bowler === m.bowler) ? 'finished bowling' : left ? new RegExp(`\\b${left % 6 ? oversOf(left) : left / 6} of 4 overs`) : 'no overs'];
  }],
  [['Who are the teams?', 'which teams are playing', 'who is playing', 'kaunsi teams khel rahi hain'], () => ['Mumbai Monsoons', 'Hyderabad Hawks']],
  [['Who is the wicketkeeper?', 'who is keeping wicket', 'wicket keeper kaun hai'], () => ['Aarav Kulkarni', 'Arjun Reddy']],
  [["Who's next to bat?"], (m) => [m.state.teams[m.state.innings - 1]!.players[m.state.nextBatter] ?? 'Nobody is left']],
  [["what's the lead", 'are they ahead of the first innings at this stage', 'what was the first innings score at this stage', 'are they behind'], (m) => {
    if (!m.state.target) return ['nothing to compare', m.batting];
    const legal = count(m.now, (b) => b.legal);
    if (!legal) return ['only just begun'];
    const before = m.all.filter((b) => b.innings === 1);
    const end = before.findIndex((b, i) => count(before.slice(0, i + 1), (x) => x.legal) === legal);
    const lead = total(m.now, (b) => b.totalRuns) - total(end < 0 ? before : before.slice(0, end + 1), (b) => b.totalRuns);
    return [lead ? new RegExp(`\\b${Math.abs(lead)} runs? ${lead > 0 ? 'ahead' : 'behind'}`) : 'level'];
  }],
  [['What did the other team score?', 'dusri team ne kitne run banaye', 'how many runs did the other team make'], (m) => {
    const first = m.all.filter((b) => b.innings === 1);
    return m.state.innings === 2 ? [`${m.state.teams[0].name} made ${total(first, (b) => b.totalRuns)}/`] : [m.state.teams[1].name, 'not batted yet'];
  }],
  [['Is it a good score?', 'is this a good total'], (m) => [m.state.target ? /same stage|only just begun/ : /finish on about \d+|too early/]],
  [['last over me kitne run aaye', 'last over mein kitne runs aaye the'], (m) => {
    const end = m.now.findLast((b) => b.overComplete);
    return end ? [amount(total(m.now.filter((b) => b.over === end.over), (b) => b.totalRuns), 'run'), `Over ${end.over + 1}`] : ['No over of this innings is complete'];
  }],
  [['kaun out hua last', 'last me kaun out hua', 'abhi kaun out hua'], (m) => [m.all.findLast((b) => b.wicket)?.wicket!.batter ?? amount(0, 'wicket')]],
  [['PLAYER ने कितने छक्के मारे'], (m) => [m.player, amount(count(m.all, (b) => b.striker === m.player && b.batRuns === 6), 'six', 'sixes')]],
  [['स्कोअर काय आहे', 'ஸ்கோர் என்ன', 'ಸ್ಕೋರ್ ಎಷ್ಟು', 'স্কোর কত', 'സ്കോർ എത്ര', 'સ્કોર કેટલો છે', 'ਸਕੋਰ ਕੀ ਹੈ'], (m) => [`${m.batting} are ${total(m.now, (b) => b.totalRuns)}/`]],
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
