import { describe, expect, it } from 'vitest';
import { answerFrom, ballsBehind, findPlayer, followUp, guessMeaning, NOT_HELD, readByCode, REFUSAL } from '../src/ask.js';
import { applyBall, newMatch, type BallEvent, type WicketKind } from '../src/scoring.js';
import { nextDelivery, type Outcome } from '../src/simulator.js';
import { TEAMS } from '../src/teams.js';

// Questions about one dismissal, pair or over. These run without the AI.
type Step = Outcome | { out: WicketKind; fielder?: string };
let state = newMatch(TEAMS, 8);
const balls: BallEvent[] = [];
function play(...steps: Step[]) {
  for (const step of steps) {
    const delivery = typeof step === 'string' ? nextDelivery(state, () => 0.7, step)
      : { batRuns: 0, extraType: null, extraRuns: 0, wicket: { kind: step.out, fielder: step.fielder ?? null } };
    const { event, next } = applyBall(state, 'demo', delivery);
    balls.push(event);
    state = next;
  }
}
const [mum, hyd] = TEAMS;
const fielder = hyd.players[5]!;
play('four', 'four', 'dot', { out: 'caught', fielder }, 'six', 'dot'); // over 1
play({ out: 'bowled' }, { out: 'lbw' }, 'four', 'dot', 'dot', 'dot'); // over 2: two wickets
play('six', 'six', 'six', 'six', 'six', 'six'); // over 3
play('six', 'six', 'six', 'two', 'dot', { out: 'runout', fielder }); // over 4
play('six', 'six', 'six', 'six', 'six', 'six'); // over 5
play('six', 'six', 'six', 'six', 'six', 'six'); // over 6

const at = () => state;
const reply = (question: string, lastResult?: string) => answerFrom(guessMeaning(question), at(), balls, lastResult);
const out = balls.filter((b) => b.wicket);
const runsOf = (name: string) => balls.filter((b) => b.striker === name).reduce((n, b) => n + b.batRuns, 0);
const boundariesOf = (name: string) => balls.filter((b) => b.striker === name && b.batRuns >= 4).length;
const batters = [...new Set(balls.map((b) => b.striker))];
const best = (of: (name: string) => number) => batters.reduce((a, b) => (of(b) > of(a) ? b : a));

describe('who got a batter out, and how', () => {
  const [caught, bowled, lbw, runout] = out as [BallEvent, BallEvent, BallEvent, BallEvent];
  it.each([
    [`Who dismissed ${caught.wicket!.batter}?`, `${caught.wicket!.batter} was caught by ${fielder} off ${caught.bowler}`],
    [`How did ${bowled.wicket!.batter} get out?`, `was bowled by ${bowled.bowler}`],
    [`who took ${lbw.wicket!.batter}'s wicket`, `was out lbw to ${lbw.bowler}`],
    [`How was ${runout.wicket!.batter} out?`, `was run out by ${fielder}`],
  ])('%s', (question, words) => expect(reply(question)).toContain(words));
  it('says when the batter is not out, or has not batted', () => {
    expect(reply(`How did ${state.teams[0].players[10]} get out?`)).toBe(`${mum.players[10]} has not batted in this match yet.`);
    expect(reply(`Who dismissed ${balls.at(-1)!.nonStriker}?`)).toMatch(/is not out, on \d+ runs?\./);
  });
  it('shows the ball it happened on', () => {
    expect(ballsBehind(guessMeaning(`Who dismissed ${caught.wicket!.batter}?`), balls)).toEqual([caught]);
  });
});

describe('boundaries, overs, pairs and partnerships', () => {
  it('names who has hit the most boundaries', () => {
    const name = best(boundariesOf);
    expect(reply('Who has hit the most boundaries?')).toContain(`${name} has hit the most boundaries: ${boundariesOf(name)}`);
  });
  it('says when the last boundary was', () => {
    const last = balls.findLast((b) => b.batRuns >= 4)!;
    for (const question of ['When was the last boundary?', 'who hit the last six']) {
      expect(reply(question)).toContain(`hit by ${last.striker} off ${last.bowler} at ball ${last.over}.${last.ball}`);
    }
  });
  it('finds the over with the most wickets', () => {
    expect(reply('Which over had the most wickets?')).toBe(`Over 2 of the ${mum.name} innings had the most wickets: 2, with ${out[1]!.bowler} bowling.`);
  });
  it.each([
    ['highest partnership?', 'What is the highest partnership?'],
  ])('works out the %s', (_name, question) => {
    const stands = [0, ...out.map((w) => balls.indexOf(w) + 1)].map((from, i) => balls.slice(from, out[i] ? balls.indexOf(out[i]) + 1 : balls.length));
    const top = Math.max(...stands.map((s) => s.reduce((n, b) => n + b.totalRuns, 0)));
    expect(reply(question)).toContain(`highest partnership is ${top} runs`);
  });
  it('counts one batter against one bowler, whichever way it is asked', () => {
    const { striker, bowler } = balls[12]!;
    const faced = balls.filter((b) => b.striker === striker && b.bowler === bowler);
    const words = `${striker} has scored ${faced.reduce((n, b) => n + b.batRuns, 0)} runs off ${faced.length} balls from ${bowler}`;
    expect(reply(`How many runs has ${bowler} conceded to ${striker}?`)).toContain(words);
    expect(reply(`How many runs did ${striker} score off ${bowler}?`)).toContain(words);
  });
  it('never answers about two players with the team total', () => {
    expect(reply(`runs ${mum.players[0]} ${mum.players[1]}`)).toBe(REFUSAL);
  });
  it('answers both halves of a two-part question', () => {
    const answer = reply('What is the score and who is bowling?');
    expect(answer).toContain(`${state.runs}/${state.wickets}`);
    expect(answer).toContain(`${balls.at(-1)!.bowler} bowled the last ball`);
  });
  it('says whether anyone has a fifty or a hundred', () => {
    const name = best(runsOf);
    expect(runsOf(name)).toBeGreaterThanOrEqual(50);
    expect(reply('Has anyone scored a fifty?')).toContain(`${name} (${runsOf(name)})`);
    expect(reply('Has anyone scored a century yet?')).toBe(`Nobody has reached 100 yet. The highest score is ${runsOf(name)}, by ${name}.`);
  });
  it('knows who won the last match', () => {
    expect(reply('Who won the last match?', 'Hyderabad Hawks won by 5 wickets')).toBe('The last match: Hyderabad Hawks won by 5 wickets.');
    expect(reply('Who won the last match?')).toBe('There is no earlier match on record yet.');
    expect(reply('पिछला मैच किसने जीता?', 'Match tied')).toBe('The last match: Match tied.');
  });
});

describe('player names', () => {
  it.each([['Kulkrni', 'Aarav Kulkarni'], ['Redy', 'Arjun Reddy'], ['Jadav', 'Om Jadhav']])('forgives a missing letter: %s', (typed, name) => {
    expect(reply(`How many runs has ${typed} scored?`)).toContain(name);
  });
  it('does not read "more" as Siddhant More', () => {
    expect(findPlayer('how many more runs do they need')).toBeNull();
    expect(findPlayer('how many more did Siddhant More score')).toBe('Siddhant More');
    expect(findPlayer('More ka score')).toBe('Siddhant More');
  });
});

describe('says why it cannot answer', () => {
  it.each(['What is the weather like?', 'Who is the captain?', 'How fast was the last ball in km/h?', "What is Dev Sawant's average?", 'Who will win?'])(
    'the data does not hold it: %s', (question) => expect(reply(question)).toBe(NOT_HELD));
  it.each(['purple monkey dishwasher', "What is Virat Kohli's score?"])(
    'it did not understand: %s', (question) => expect(reply(question)).toBe(REFUSAL));
  it('has different words for the two', () => expect(NOT_HELD).not.toBe(REFUSAL));
});

describe('questions about what the screen shows', () => {
  const rate = () => (state.runs * 6) / state.legalBalls;
  const left = () => state.oversPerInnings * 6 - state.legalBalls;
  it.each(['What is the projected score?', 'projected total'])('%s', (question) => {
    expect(reply(question)).toContain(`finish on about ${Math.round(state.runs + (rate() * left()) / 6)}`);
  });
  it.each(['How many balls are left?', 'balls remaining', 'kitne ball bache hain'])('%s', (question) => {
    expect(reply(question)).toContain(`${left()} balls left`);
  });
  it.each(['How many wickets are left?', 'wickets in hand'])('%s', (question) => {
    expect(reply(question)).toContain(`${10 - state.wickets} wickets in hand`);
  });
  it('names who is not out, and who is still to bat', () => {
    const side = state.teams[state.innings - 1]!.players;
    expect(reply('Who is not out?')).toBe(`${side[state.striker]} and ${side[state.nonStriker]} are at the crease, not out.`);
    expect(reply('Who bats next?')).toContain(`${side[state.nextBatter]} is next in`);
  });
  it('gives the win chance in a chase, and says when there is none yet', () => {
    expect(reply('What is the win chance?')).toContain('worked out during the chase');
    const chase = { ...state, innings: 2 as const, target: state.runs + 10 };
    const answer = answerFrom(guessMeaning("What are Mumbai's chances of winning?"), chase, balls);
    expect(answer).toMatch(/\d+% chance of winning/);
  });
  it('names the bowler who has conceded the most, not the top scorer', () => {
    const conceded = (name: string) => balls.filter((b) => b.bowler === name).reduce((n, b) => n + b.batRuns + (b.legal ? 0 : b.extraRuns), 0);
    const bowlers = [...new Set(balls.map((b) => b.bowler))];
    const worst = bowlers.reduce((a, b) => (conceded(b) > conceded(a) ? b : a));
    expect(reply('Who has conceded the most runs?')).toContain(`${worst} has conceded the most runs: ${conceded(worst)}`);
  });
  it('counts maiden overs', () => {
    expect(reply('How many maidens have been bowled?')).toBe('No maiden over has been bowled yet.');
    let quiet = newMatch(TEAMS, 8);
    const dots: BallEvent[] = [];
    for (let i = 0; i < 6; i++) {
      const { event, next } = applyBall(quiet, 'demo', nextDelivery(quiet, () => 0.7, 'dot'));
      dots.push(event);
      quiet = next;
    }
    expect(answerFrom(guessMeaning('any maidens?'), quiet, dots)).toBe(`There has been 1 maiden over, by ${dots[0]!.bowler}.`);
  });
  it.each([
    ['kitne over ho gaye', () => `${state.runs}/${state.wickets}`],
    ['Did anyone get out?', () => 'The last to fall was'],
    ['Tell me about the partnership', () => 'have added'],
    ['Which team is batting?', () => `${state.teams[state.innings - 1]!.name} are ${state.runs}/${state.wickets}`],
  ])('%s', (question, words) => expect(reply(question)).toContain(words()));
  it("reads a name's owner without the apostrophe", () => {
    const { bowler } = balls[0]!;
    expect(reply(`What is ${bowler}s economy?`)).toContain(`${bowler} `);
    expect(reply(`What is ${bowler}s economy?`)).toContain('economy');
  });
  it.each(['Who is going to be man of the match?', 'Where is the match being played?'])(
    'the data does not hold it: %s', (question) => expect(reply(question)).toBe(NOT_HELD));
});

// Seen live: the AI took "his strike rate" for the best strike rate of the match. Code reads these without it.
describe('one player, and the last wicket, never need the AI', () => {
  const player = mum.players[0]!;
  it.each([
    `What is ${player} strike rate?`, `What is ${player}'s strike rate?`, `strike rate of ${player}`, `${player}'s economy`,
    `How many runs has ${player} scored?`, `How many wickets has ${player} taken?`, `How many balls has ${player} faced?`,
    `${player} wickets`, `${player} runs`, `${player} score`, `${player}'s figures`, `${player} ke kitne wickets hain`, `${player} ka score kya hai`, `runs by ${player}`, `${player} stats`,
    `${player} ne kitne runs banaye`, `${player} ka strike rate kya hai`, `How is ${player} doing?`,
  ])('%s', (question) => expect(readByCode(question)).toMatchObject({ intent: 'player', player }));
  it('still tells how a batter got out', () => {
    expect(readByCode(`How did ${player} get out?`)).toMatchObject({ intent: 'how_out' });
    expect(readByCode(`Who took ${player} wicket?`)).toMatchObject({ intent: 'how_out' });
  });
  it.each(['Who was the last wicket?', 'Who got out last?', 'last wicket kiska tha', 'last wicket kisne liya', 'Who took the last wicket?'])(
    '%s', (question) => expect(readByCode(question)).toMatchObject({ intent: 'wickets', player: null }));
});

// A phone writes a spoken name the common way, so none of these may need the AI.
describe('names spelled the common way', () => {
  it.each([
    ['verma', 'Manoj Varma'], ['sheikh', 'Farhan Shaikh'], ['shaik', 'Farhan Shaikh'], ['sheik', 'Farhan Shaikh'], ['gowda', 'Pranav Goud'], ['gaud', 'Pranav Goud'],
    ['jadav', 'Om Jadhav'], ['bhosale', 'Tejas Bhosle'], ['kulkarny', 'Aarav Kulkarni'], ['kartik', 'Karthik Rao'], ['naidoo', 'Tarun Naidu'],
    ['siddharth', 'Siddhant More'], ['siddhanth', 'Siddhant More'], ['udai', 'Uday Shankar'], ['yadev', 'Vikram Yadav'], ['emran', 'Imran Baig'], ['imraan', 'Imran Baig'],
    ['gokhle', 'Yash Gokhale'], ['merchand', 'Kabir Merchant'], ['tambay', 'Nikhil Tambe'], ['padnekar', 'Rohan Pednekar'], ['tejaa', 'Charan Teja'], ['raheem', 'Rahim Pasha'],
    ['ishan', 'Ishaan Rane'], ['eshaan', 'Ishaan Rane'], ['kabeer', 'Kabir Merchant'], ['sawanth', 'Dev Sawant'], ['vikrum', 'Vikram Yadav'], ['nikil', 'Nikhil Tambe'],
  ])('%s is %s', (typed, player) => {
    const heard = typed[0]!.toUpperCase() + typed.slice(1);
    for (const question of [`How many wickets has ${heard} taken?`, `How is ${heard} doing?`, `${typed} ne kitne runs banaye`, `${heard}'s strike rate`]) {
      expect(readByCode(question), question).toMatchObject({ intent: 'player', player });
    }
  });
  it('reads a full name with one part spelled differently', () => {
    expect(readByCode('Farhan Sheikh ne kitne wicket liye')).toMatchObject({ player: 'Farhan Shaikh' });
    expect(guessMeaning('Siddharth More wickets')).toMatchObject({ intent: 'player', player: 'Siddhant More' });
  });
  it.each(['Shafali Verma runs', 'Rohit Verma runs', 'Siddharth Kaul wickets', 'Suresh Raina runs', 'Umran Malik wickets', 'Sam Curran runs', 'Dinesh Kartik runs', 'Ishan Kishan runs'])(
    'a real cricketer is still refused: %s', (question) => expect(reply(question)).toBe(REFUSAL));
});

describe('follow-up questions', () => {
  const name = () => best(runsOf);
  const before = () => ['Who is the top scorer?', `${name()} is the top scorer of the match so far.`];
  const follow = (question: string, said: string[]) => {
    const full = followUp(question, said);
    return full === null ? null : reply(full);
  };
  it.each(['What is his strike rate?', 'and his sixes?', 'how many balls has he faced?', 'uske kitne fours hain'])(
    '"%s" is about the player just named', (question) => expect(follow(question, before())).toContain(name()));
  it('puts the name in as an owner, so "his strike rate" reads as one player\'s', () => {
    expect(followUp('What is his strike rate?', before())).toBe(`What is ${name()}'s strike rate?`);
    expect(followUp('uska economy?', before())).toBe(`${name()}'s economy?`);
    expect(followUp('how did he get out?', before())).toBe(`how did ${name()} get out?`);
  });
  it('knows the player when the first question spelled the name differently', () => {
    expect(followUp('and his economy?', ['How is Sheikh doing?', 'x'])).toBe("and Farhan Shaikh's economy?");
  });
  it('asks which player when it cannot tell', () => {
    expect(followUp('What is his strike rate?', [])).toBeNull();
    expect(followUp('and his sixes?', ['compare', `${mum.players[0]} and ${mum.players[1]} share it.`])).toBeNull();
  });
  it('leaves alone a question that names someone, or has no "his"', () => {
    expect(followUp(`how many sixes has ${mum.players[1]} hit, and has he got out?`, before())).toContain(mum.players[1]!);
    expect(followUp('what is the score', before())).toBe('what is the score');
    expect(followUp('score kya he', before())).toBe('score kya he');
  });
});
