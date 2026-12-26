import { describe, expect, it } from 'vitest';
import { answerFrom, ballsBehind } from '../src/answer.js';
import { NOT_HELD, REFUSAL, STRANGER } from '../src/meaning.js';
import { findPlayer, followUp, guessMeaning, readByCode } from '../src/read.js';
import { applyBall, newMatch, stateAfter, type BallEvent, type WicketKind } from '../src/scoring.js';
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
  it.each(['What is the weather like?', 'Who is the captain?', 'How fast was the last ball in km/h?', "What is Dev Sawant's average?"])(
    'the data does not hold it: %s', (question) => expect(reply(question)).toBe(NOT_HELD));
  it.each(['purple monkey dishwasher', 'how many blorps did the wug hit'])(
    'it did not understand: %s', (question) => expect(reply(question)).toBe(REFUSAL));
  it.each(['how many catches were dropped', 'when does the match start', 'how is the pitch', 'what will happen in the next over', 'who will bowl next over'])(
    'the live site said it did not understand: %s', (question) => expect(reply(question)).toBe(NOT_HELD));
  it('has different words for the two', () => expect(new Set([NOT_HELD, REFUSAL, STRANGER]).size).toBe(3));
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

// Every question here was asked of the live site on 25 December and got a wrong answer or none.
describe('asked of the live site', () => {
  const faced = (name: string) => balls.filter((b) => b.striker === name && b.extraType !== 'wide').length;
  const legal = balls.filter((b) => b.legal);
  it.each([`How many catches has ${fielder} taken?`, `${fielder} catches`, `catches by ${fielder}`, `${fielder} ne kitne catch pakde`, `did ${fielder} take a catch`, `has ${fielder} taken any catches`, `${fielder} catch`])(
    'one fielder: %s', (question) => {
      expect(reply(question)).toBe(`${fielder} has taken 1 catch in the match so far: ${out[0]!.wicket!.batter}.`);
      expect(ballsBehind(guessMeaning(question), balls)).toEqual([out[0]]);
    });
  it.each(['Who opened the batting?', 'who are the openers', 'opening batters', 'Who opened for Mumbai?', 'opening kisne ki', 'who faced the first ball'])('%s', (question) =>
    expect(reply(question)).toBe(`${mum.players[0]} and ${mum.players[1]} opened the batting for ${mum.name}, and ${mum.players[0]} faced the first ball.`));
  it('names who opened the bowling', () => expect(reply('Who opened the bowling?')).toBe(`${balls[0]!.bowler} opened the bowling for ${hyd.name}.`));
  it.each(['who hit the biggest six', 'longest six of the match', 'sabse lamba chhakka kisne mara', 'How long was that six?', 'biggest hit'])(
    'no distance is stored: %s', (question) => expect(reply(question)).toBe(NOT_HELD));
  it.each(['Who has faced the most balls?', 'most balls faced', 'sabse zyada balls kisne khele'])('%s', (question) => {
    const name = best(faced);
    expect(reply(question)).toContain(`${name} has faced the most balls: ${faced(name)}`);
  });
  it.each(['Who is the fastest scorer?', 'who is scoring the fastest', 'fastest batter', 'sabse tez kaun khel raha hai'])('%s', (question) =>
    expect(reply(question)).toContain('has the best strike rate'));
  it('tells who caught the last wicket, or that it was no catch', () => {
    expect(reply('Who caught the last wicket?')).toMatch(new RegExp(`^The last wicket was not a catch\\. .* was run out by ${fielder}`));
    const caught = balls.slice(0, 4);
    expect(answerFrom(guessMeaning('who caught the last wicket'), state, caught)).toContain(`was caught by ${fielder}`);
    for (const question of ['last catch', 'who took the last catch']) expect(reply(question)).toMatch(new RegExp(`^${out[0]!.wicket!.batter} was caught by ${fielder}`));
    expect(answerFrom(guessMeaning('who caught the last wicket'), state, balls.slice(0, 2))).toBe('No wicket has fallen yet.');
  });
  it('names who has bowled the most overs', () => {
    const bowled = (name: string) => legal.filter((b) => b.bowler === name).length;
    const top = Math.max(...legal.map((b) => bowled(b.bowler)));
    const names = [...new Set(legal.map((b) => b.bowler))].filter((n) => bowled(n) === top);
    for (const question of ['Who has bowled the most overs?', 'most overs bowled', 'sabse zyada overs kisne dale']) {
      expect(reply(question)).toContain(names.join(' and '));
      expect(reply(question)).toContain(`${Math.floor(top / 6)}.${top % 6}`);
    }
  });
  it('counts singles, twos, free hits and legal balls', () => {
    const extra: BallEvent[] = [];
    let s = newMatch(TEAMS, 8);
    for (const step of ['single', 'single', 'noball', 'wide', 'single', 'two'] as const) {
      const { event, next } = applyBall(s, 'demo', nextDelivery(s, () => 0.7, step));
      extra.push(event);
      s = next;
    }
    const ask = (question: string) => answerFrom(guessMeaning(question), s, extra);
    const singles = extra.filter((b) => b.batRuns === 1).length;
    expect(ask('How many singles have been hit?')).toBe(`There have been ${singles} singles in the match so far.`);
    expect(ask('kitne singles')).toContain(`${singles} singles`);
    expect(ask('How many twos?')).toContain(`${extra.filter((b) => b.batRuns === 2).length} two`);
    expect(ask('How many free hits have there been?')).toBe('There has been 1 free hit in the match so far.');
    expect(ask('How many legal balls have been bowled?')).toBe(`4 legal balls have been bowled in the ${mum.name} innings (0.4 overs), and 2 wides or no-balls besides.`);
    expect(ask('how many balls have been bowled')).toContain('4 legal balls');
    expect(reply(`How many singles has ${batters[0]} hit?`)).toBe(`${batters[0]} has hit no singles in the match so far.`);
  });
  it.each(['Which over had no runs?', 'any over without runs', 'was there an over with no runs'])('%s', (question) =>
    expect(reply(question)).toBe('No maiden over has been bowled yet.'));
  it.each(['scored and how did he get out', 'score and how was he out'])('one player\'s runs and dismissal: %s', (words) => {
    const { batter } = out[1]!.wicket!;
    const answer = reply(`How many runs ${words.startsWith('scored') ? 'has' : 'did'} ${batter} ${words}?`);
    expect(answer).toContain('was bowled by');
    expect(answer).toContain(`for ${runsOf(batter)} run`);
  });
  it.each(["what's the scroe", 'socre?', 'whats the scor', 'స్కోరు ఎంత?', 'స్కోర్ ఎంత'])('%s', (question) =>
    expect(reply(question)).toContain(`${state.runs}/${state.wickets}`));
  it.each([['ఎన్ని సిక్సర్లు కొట్టారు?', 'six'], ['ఎన్ని వికెట్లు పడ్డాయి?', 'wicket'], ['ఎవరు బ్యాటింగ్ చేస్తున్నారు?', 'on strike'], ['టార్గెట్ ఎంత?', 'target']])(
    '%s', (question, word) => expect(reply(question)).toContain(word));
  it('gives the last wicket of the innings before when this one has none', () => {
    let s = newMatch(TEAMS, 1);
    const played: BallEvent[] = [];
    for (const step of ['dot', 'wicket', 'single', 'dot', 'dot', 'dot', 'four'] as const) {
      const { event, next } = applyBall(s, 'demo', nextDelivery(s, () => 0.7, step));
      played.push(event);
      s = next;
    }
    const fell = played[1]!;
    const answer = answerFrom(guessMeaning('Who was the last wicket?'), s, played);
    expect(answer).toBe(`${hyd.name} have lost 0 wickets. The last to fall was ${fell.wicket!.batter} in the ${mum.name} innings, ${{ bowled: 'bowled', lbw: 'lbw', caught: 'caught', stumped: 'stumped', runout: 'run out' }[fell.wicket!.kind]}${fell.wicket!.fielder ? ` by ${fell.wicket!.fielder}` : ''} at ball 0.2 with ${fell.bowler} bowling.`);
    expect(ballsBehind(guessMeaning('Who was the last wicket?'), played, 2)).toEqual([fell]);
    expect(answerFrom(guessMeaning('How many wickets have Hyderabad lost?'), s, played)).toBe(`${hyd.name} have lost 0 wickets.`);
  });
  // Found by trying variations of the questions above: each looked like a question it is not.
  it.each(['opening partnership', 'How much was the opening partnership?', 'opening stand runs'])('%s', (question) => {
    const pair = balls.slice(0, 4);
    expect(reply(question)).toBe(`The opening pair of ${mum.name}, ${mum.players[0]} and ${mum.players[1]}, added ${pair.reduce((n, b) => n + b.totalRuns, 0)} runs from 4 balls.`);
    expect(ballsBehind(guessMeaning(question), balls)).toEqual(pair);
  });
  it('says who caught a named batter, and who caught any numbered wicket', () => {
    expect(reply(`Who caught ${out[0]!.wicket!.batter}?`)).toContain(`was caught by ${fielder} off`);
    expect(reply('Who caught the first wicket?')).toContain(`caught by ${fielder}`);
  });
  it('counts catches', () => {
    expect(reply('How many catches have been taken?')).toBe('There has been 1 catch in the match so far.');
    expect(reply(`How many catches did ${hyd.name} take?`)).toContain('1 catch');
  });
  it.each(['How many overs had no runs?', 'overs without runs'])('%s', (question) => expect(reply(question)).toBe('No maiden over has been bowled yet.'));
  // Refused until 25 December. Now the runs from one kind of hit have an answer of their own.
  it('counts the runs that came in singles', () => expect(reply('how many runs came in singles')).toBe('There have been 0 singles in the match so far.'));
  it('names the bowler of the last over', () => expect(reply('Who bowled the last over?')).toContain(balls.at(-1)!.bowler));
  it.each([
    'which over had runs', 'over with no wickets', 'opener score', 'free hit runs', 'how many runs off free hits', 'who took the best catch', 'who opened the scoring',
  ])('is not answered with something close: %s', (question) => expect(reply(question)).toBe(REFUSAL));
  // Refused until 26 December, because only one half would have been answered.
  it('answers two questions about two batters in full', () => {
    expect(reply(`how many runs did ${batters[0]} score and how did ${batters[1]} get out`)).toBe(`${reply(`how many runs did ${batters[0]} score`)} ${reply(`how did ${batters[1]} get out`)}`);
  });
  it.each([
    ['first wicket kab gira', () => 'when the first wicket fell'], ['last wicket kaise gira', () => 'The last to fall was'], ['last wicket kab gira', () => 'The last to fall was'],
    ['best bowling figures', () => 'has the best figures'], ["who hasn't batted yet", () => reply('who is yet to bat')], ['who has not batted', () => reply('who is yet to bat')],
  ])('%s', (question, words) => expect(reply(question)).toContain(words()));
  it('names who has the most singles', () => {
    let s = newMatch(TEAMS, 8);
    const played = (['single', 'dot', 'dot', 'single'] as const).map((step) => {
      const { event, next } = applyBall(s, 'demo', nextDelivery(s, () => 0.7, step));
      s = next;
      return event;
    });
    expect(answerFrom(guessMeaning('who hit the most singles'), s, played)).toMatch(/have the most singles, 1 each/);
  });
  it("counts a batter's dot balls and a bowler's", () => {
    const { striker, bowler } = balls[0]!;
    const dots = (own: BallEvent[]) => own.filter((b) => b.legal && !b.batRuns).length;
    expect(reply(`${striker} dot balls`)).toContain(`${dots(balls.filter((b) => b.striker === striker))} dot ball`);
    expect(reply(`how many dot balls has ${bowler} bowled`)).toContain(`${dots(balls.filter((b) => b.bowler === bowler))} dot ball`);
  });
  it('never calls a chase hopeless or certain while it is alive', () => {
    const alive = { ...state, innings: 2 as const, target: 121, runs: 0, wickets: 0, legalBalls: 0, oversPerInnings: 10 };
    const chance = (s: typeof state) => answerFrom(guessMeaning('win chance'), s, balls);
    expect(chance({ ...alive, runs: 0, legalBalls: 30 })).toMatch(/a less than 1% chance of winning and .* more than 99%/);
    expect(chance({ ...alive, runs: 119 })).toMatch(/a more than 99% chance of winning and .* less than 1%/);
  });
});

// Found by asking 37,000 questions of simulated matches: "bro" in front sent these to a loose rule for something close.
describe('small talk around a question changes nothing', () => {
  const player = balls[0]!.striker;
  const questions = ['How many wickets are left?', 'who has bowled the most dot balls', 'What is the highest partnership?', 'most runs in an over',
    'Who has conceded the most runs?', `who got ${player} out`, 'What is the score?', `How many sixes has ${player} hit?`];
  it.each(questions)('%s', (question) => {
    const plain = reply(question);
    expect(plain).not.toBe(REFUSAL);
    for (const said of [`bro ${question}`, `hey, ${question}`, `yaar ${question}`, `${question} bhai`, `ok so ${question}`, `and ${question}`, `can you tell me ${question}`,
      `hi bro, can you please tell me ${question}`, `${question} yaar please`, `bhai batao ${question}`, `I want to know ${question}`]) expect(reply(said), said).toBe(plain);
  });
  it.each([
    ['score bata do yaar', () => reply('score')], ['how many are out', () => reply('wickets')], ['how many wickets down', () => reply('wickets')],
    ['how much more to win', () => reply('target')], [`tell me about ${player}`, () => reply(`how is ${player} doing`)], [`is ${player} still batting`, () => reply(`how was ${player} out`)],
    [`${player} ne kitne chhakke mare`, () => reply(`how many sixes has ${player} hit`)], ['who are the batsmen', () => reply('who is batting')],
    [`who took the wicket of ${player}`, () => reply(`who dismissed ${player}`)], ['who is leading with the bat', () => reply('top scorer')],
  ])('%s', (question, same) => { expect(reply(question)).toBe(same()); expect(reply(question)).not.toBe(REFUSAL); });
  // With a word the exact forms do not have, the loose rules must refuse and not answer something near it.
  it.each(['the biggest of the partnership', 'the longest of the overs'])('no near answer: %s', (question) => expect([REFUSAL, reply('highest partnership')]).toContain(reply(question)));
});

// A phone writes a spoken name the common way, so none of these may need the AI.
// Each was asked of the live site by a strict judge, and was refused or answered about something else.
describe('two players side by side', () => {
  const [a, b] = batters as [string, string];
  const own = (name: string) => balls.filter((x) => x.striker === name);
  const faced = (name: string) => own(name).filter((x) => x.extraType !== 'wide').length;
  const ahead = (of: (name: string) => number) => (of(a) === of(b) ? 'They are level.' : `${of(a) > of(b) ? a : b} is ahead.`);
  it.each([`who has scored more, ${a} or ${b}`, `has ${a} scored more runs than ${b}`, `${a} aur ${b} me se kisne zyada run banaye`, `${a} or ${b}, who has more runs`])(
    'runs: %s', (question) => {
      const answer = reply(question);
      expect(answer).toContain(`${a} has ${runsOf(a)} run`);
      expect(answer).toContain(`${b} has ${runsOf(b)} run`);
      expect(answer).toContain(ahead(runsOf));
    });
  it('strike rates, and nobody else', () => {
    const rate = (name: string) => (runsOf(name) * 100) / faced(name);
    expect(reply(`who has the better strike rate, ${a} or ${b}`)).toBe(
      `${a} has a strike rate of ${rate(a).toFixed(2)}, and ${b} has a strike rate of ${rate(b).toFixed(2)}. ${ahead(rate)}`);
  });
  it('economy, where lower is better', () => {
    const [x, y] = [...new Set(balls.map((ball) => ball.bowler))] as [string, string];
    const cost = (name: string) => balls.filter((ball) => ball.bowler === name).reduce((n, ball) => n + ball.batRuns + (ball.legal ? 0 : ball.extraRuns), 0) / balls.filter((ball) => ball.bowler === name && ball.legal).length;
    expect(reply(`which bowler has the better economy, ${x} or ${y}`)).toContain(`${cost(x) < cost(y) ? x : y} is ahead.`);
  });
  it.each([`compare ${a} and ${b}`, `${a} vs ${b}`, `who is better, ${a} or ${b}`])('all their figures: %s', (question) => {
    expect(reply(question)).toContain(`${a} has ${runsOf(a)} run`);
    expect(reply(question)).toContain(`${b} has ${runsOf(b)} run`);
  });
  it.each([`${a} to ${b}`, `who will score more, ${a} or ${b}`])(
    'still does not answer something else: %s', (question) => expect([REFUSAL, NOT_HELD]).toContain(reply(question)));
});

describe('how the match stands, and who is bowling', () => {
  it.each(['yaar abhi match ka kya haal hai', 'match ka haal batao', "what's going on", 'kya chal raha hai', 'how is the match going'])(
    'the score: %s', (question) => expect(reply(question)).toBe(reply('What is the score?')));
  it.each(['bhai kaun jeet raha hai', 'who is winning', "who's ahead"])('who is on top: %s', (question) => {
    expect(reply(question)).toBe(reply('what is the win chance'));
    expect(reply(question)).toContain(`${mum.name} are batting first and are`);
  });
  it('counts the overs a bowler has left', () => {
    const [x] = balls as [BallEvent]; // eight overs a side: the first three bowlers have two each, and the others one
    expect(reply(`how many overs does ${x.bowler} have left`)).toBe(`${x.bowler} has no overs left, having bowled 2.0.`);
    expect(reply(`how many more overs can ${balls.find((ball) => ball.over === 1)!.bowler} bowl`)).toContain('has 1 of 2 overs left');
    expect(reply(`${mum.players.at(-1)} ke kitne over bache hain`)).toContain('will bowl in the next innings');
    expect(reply(`how many overs does ${hyd.players[0]} have left`)).toContain('is not one of the 5 bowlers');
  });
  it('counts them in other words too, and says when there are none', () => {
    const name = balls.find((ball) => ball.over === 1)!.bowler;
    for (const question of [`how many overs are left for ${name}`, `does ${name} have any overs left`, `can ${name} bowl another over`, `has ${name} finished his overs`]) {
      expect(reply(question), question).toBe(reply(`how many overs does ${name} have left`));
    }
  });
  it('knows who "he" is when the question asks who is batting', () => {
    const rate = (name: string) => ((runsOf(name) * 100) / faced(name)).toFixed(2);
    const runsOf = (name: string) => balls.filter((b) => b.striker === name).reduce((n, b) => n + b.batRuns, 0);
    const faced = (name: string) => balls.filter((b) => b.striker === name && b.extraType !== 'wide').length;
    for (const question of ["who's batting and what's his strike rate", 'who is batting and how many has he scored', 'who is on strike and what is his strike rate']) {
      expect(followUp(question, []), question).toBe(question);
      const said = reply(question);
      const pair = mum.players.filter((name) => said.includes(name));
      expect(pair, said).toHaveLength(2);
      for (const name of pair) expect(said).toContain(faced(name) ? `${name} has ${runsOf(name)} run${runsOf(name) === 1 ? '' : 's'} off ${faced(name)} ball${faced(name) === 1 ? '' : 's'} (strike rate ${rate(name)})` : `${name} has not faced a ball yet`);
    }
    const bowling = 'which bowler is bowling and what are his figures';
    expect(followUp(bowling, [])).toBe(bowling);
    expect(reply(bowling)).toBe(reply('how is the current bowler doing'));
  });
  it('counts the balls since the last boundary', () => {
    const at = balls.findLastIndex((b) => b.batRuns >= 4);
    const since = balls.slice(at + 1).filter((b) => b.legal).length;
    for (const question of ['how many balls since the last boundary', 'how long since the last boundary', 'when was the last boundary']) {
      expect(reply(question), question).toContain(since ? `${since} legal ball${since === 1 ? ' has' : 's have'} been bowled since.` : 'No legal ball has been bowled since.');
    }
    expect(reply('balls since last four')).toBe(reply('when was the last four'));
  });
  it('sets a batter against a bowler with what happened between them', () => {
    const { striker, bowler } = balls[0]!;
    const between = reply(`how many runs has ${striker} scored off ${bowler}`);
    for (const question of [`${striker} aur ${bowler} ka muqabla`, `${bowler} vs ${striker}`]) expect(reply(question), question).toContain(between);
  });
  it('knows who "he" is when the question names the bowler', () => {
    for (const question of ["who's bowling right now and how many has he gone for", 'who is bowling and what are his figures']) {
      expect(followUp(question, [])).toBe(question);
      expect(reply(question)).toBe(reply('how is the current bowler doing'));
      expect(reply(question)).toContain(balls.at(-1)!.bowler);
    }
  });
  it.each([['kitne run chahiye jeetne ke liye', 'what is the target'], ['who hit the most sixes', 'how many sixes'], ['who is tpo scorer', 'who is the top scorer'],
    ['ఎవరు ఎక్కువ పరుగులు చేశారు', 'who is the top scorer'], [`is ${batters[0]} still in`, `how did ${batters[0]} get out`], [`hw did ${batters[0]} gt out`, `how did ${batters[0]} get out`]])(
    '%s', (question, same) => expect(reply(question)).toBe(reply(same)));
});

// Refused, or answered about something else, when 105,000 such questions were asked of simulated matches.
describe("one player's runs, or the runs so far, in part of the match", () => {
  const [first] = balls as [BallEvent];
  const { striker: batter, bowler } = first;
  const runs = (list: BallEvent[]) => list.reduce((n, b) => n + b.batRuns, 0);
  const inOne = balls.filter((b) => b.over === 0);
  it.each([
    [`How many runs by ${batter} in over 1?`, `${batter} has scored ${runs(inOne.filter((b) => b.striker === batter))} runs in over 1 of the ${mum.name} innings.`],
    [`how many runs did ${batter} score in the first 2 overs`, `${batter} has scored ${runs(balls.filter((b) => b.striker === batter && b.over < 2))} runs in overs 1 to 2 of the ${mum.name} innings.`],
    [`runs off ${bowler} in over 1`, `${bowler} has conceded ${runs(inOne)} runs in over 1 of the ${mum.name} innings.`],
    [`how many runs has ${bowler} conceded in the first innings`, `${bowler} has conceded ${runs(balls.filter((b) => b.bowler === bowler))} runs in the ${mum.name} innings.`],
    ['runs scored in the first innings', reply('score in the first innings')],
  ])('%s', (question, answer) => expect(reply(question)).toBe(answer));

  it('counts a powerplay that is still going, but gives no score after overs that are not over', () => {
    const early = balls.slice(0, 15);
    const then = (question: string) => answerFrom(guessMeaning(question), stateAfter(state, early), early);
    const total = early.reduce((n, b) => n + b.totalRuns, 0);
    expect(then('How many runs in the powerplay?')).toBe(`There have been ${total} runs in overs 1 to 3 of the ${mum.name} innings so far.`);
    expect(then('What was the score after 6 overs?')).toContain('no score after 6 yet');
  });
});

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
    'a real cricketer is still refused: %s', (question) => expect([REFUSAL, STRANGER]).toContain(reply(question)));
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
