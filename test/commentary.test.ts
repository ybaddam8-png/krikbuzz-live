import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildPrompt, createPlanner, EXAMPLES, fill, freshest, isGrounded, isPraise, isWorthSaying, linesFrom, linesToReword, lookAhead, pickLine, rowId, summarise, templateLine,
} from '../src/commentary.js';
import { ballsSince, bowl, getMatch, seedDemoMatch, type LiveBall } from '../src/matches.js';
import { applyBall, newMatch, type BallEvent, type Delivery } from '../src/scoring.js';
import { nextDelivery } from '../src/simulator.js';
import { situations } from '../src/situation.js';
import { TEAMS } from '../src/teams.js';
import { markedLines, SPECIAL, unmarked, VOICE, voiceLines } from '../src/voice.js';
import { fakeLlm, pool, resetDatabase } from './helpers.js';

const state = newMatch(TEAMS, 20);
const ball = (outcome: Parameters<typeof nextDelivery>[2]) => applyBall(state, 'demo', nextDelivery(state, () => 0.1, outcome)).event;
const striker = TEAMS[0].players[0]!;
const surname = striker.split(' ')[1]!;

describe('grounding', () => {
  it('accepts lines that match the ball', () => {
    expect(isGrounded(`${surname} sends it away for FOUR, superb!`, ball('four'))).toBe(true);
    expect(isGrounded('Caught! Huge moment in this match.', ball('wicket'))).toBe(true);
    expect(isGrounded('Nothing doing there, tidy from the bowler.', ball('dot'))).toBe(true);
  });
  // Seen live: an lbw announced as "caught lbw".
  it('accepts only the way the batter was really out', () => {
    const said = {
      caught: 'Caught! What a moment.', bowled: 'Bowled him, a huge wicket.', lbw: 'Given lbw, a huge wicket.',
      stumped: 'Stumped, and off goes the batter.', runout: 'Run out! What a mix-up.',
    } as const;
    for (const kind of Object.keys(said) as (keyof typeof said)[]) {
      const out = { ...ball('wicket'), wicket: { kind, batter: striker, fielder: null } };
      for (const [other, line] of Object.entries(said)) expect(isGrounded(line, out), `${line} for ${kind}`).toBe(other === kind);
      expect(isGrounded('OUT! A big moment in this match.', out), kind).toBe(true);
    }
    const lbw = { ...ball('wicket'), wicket: { kind: 'lbw' as const, batter: striker, fielder: null } };
    expect(isGrounded('OUT! He is caught lbw and has to head back.', lbw)).toBe(false);
  });
  // Seen live: "down the leg side", when the data has no side.
  it.each(['Sprayed down the leg side.', 'Too wide outside the off side.', 'That one drifts down leg.', 'Wide on the legside.',
    'Shaikh oversteps the tramlines for an extra.', 'Drifting well outside the off.', 'Wide outside off.'])(
    'rejects "%s"', (line) => expect(isGrounded(line, ball('wide'))).toBe(false));
  it('rejects invented facts', () => {
    expect(isGrounded(`${surname} moves to 50 with that one`, ball('four'))).toBe(false);
    expect(isGrounded('That is six, enormous!', ball('four'))).toBe(false);
    expect(isGrounded('He is out, what a catch!', ball('single'))).toBe(false);
    expect(isGrounded(`Lovely from ${TEAMS[0].players[4]}`, ball('single'))).toBe(false);
    expect(isGrounded('A century for the opener!', ball('six'))).toBe(false);
    expect(isGrounded('', ball('dot'))).toBe(false);
  });
  // The first three are real lines from the live site. The ball data holds no length, shot or spell.
  it('rejects detail that the ball data cannot hold', () => {
    for (const line of [
      'Watchful against this good length delivery.', 'He starts his spell with a tidy one.', 'Found the gap with a clever flick.',
      'Driven hard through the covers!', 'A yorker right at the stumps.', 'Tidy first ball of the over.',
      'Worked away quietly in the deep.',
    ]) expect(isGrounded(line, ball('dot')), line).toBe(false);
    expect(isGrounded('Launched deep into the stands!', ball('six'))).toBe(true);
    for (const line of ['SIX! That finds the top tier of the ground.', 'Onto the roof!']) expect(isGrounded(line, ball('six')), line).toBe(false);
    expect(isGrounded('Launched deep into the stands!', ball('dot'))).toBe(false);
    expect(isGrounded('Nobody is running on that one.', ball('dot'))).toBe(true);
  });
  // All from the live site. The ball data says only that no run came.
  it('rejects a description of how a dot ball was played', () => {
    for (const line of [
      'Plays and misses at that one.', 'Defends solidly with no run resulting.', 'Leaves that one alone for no run.',
      'Blocks it safely for no run.', 'Solid defense against the bowler.', 'Blocks it firmly into the turf.',
      'Another solid defensive stroke.', 'Starts with a defensive dot.',
    ]) expect(isGrounded(line, ball('dot')), line).toBe(false);
  });
  // The same words are welcome when the ball's own play says so.
  it('accepts the length, shot, place and fielder of this ball, and no other', () => {
    const [bowler, fielder] = [ball('four').bowler, TEAMS[1].players[3]!];
    const four = { ...ball('four'), play: { length: 'full', shot: 'drive', place: 'deep cover', fielder: null } } as BallEvent;
    for (const line of ['Full, and driven through the covers for FOUR!', 'FOUR! Beautiful drive past deep cover.', 'Found the gap on the off side.']) {
      expect(isGrounded(line, four), line).toBe(true);
    }
    for (const line of [
      'Short, and pulled away for FOUR!', 'A yorker, dug out for FOUR!', 'FOUR! Driven past mid-off.', 'FOUR! Driven past long-on.',
      'FOUR through midwicket!', 'FOUR down the leg side!', 'FOUR! Straight past point.', `${bowler} drives it for FOUR!`,
    ]) expect(isGrounded(line, four), line).toBe(false);

    const dot = { ...ball('dot'), play: { length: 'good length', shot: 'defend', place: 'cover', fielder } } as BallEvent;
    expect(isGrounded(`Defended to cover, where ${fielder} tidies up.`, dot)).toBe(true);
    for (const line of ['Defended to deep cover.', 'He leaves that one alone.', 'Beaten by a good length ball.', `${fielder} faces and defends.`]) {
      expect(isGrounded(line, dot), line).toBe(false);
    }
    const left = { ...ball('dot'), play: { length: 'short', shot: 'leave', place: null, fielder: null } } as BallEvent;
    expect(isGrounded('Short, left alone, and through to the keeper.', left)).toBe(true);
    const wide = { ...ball('wide'), play: { length: null, shot: null, place: null, fielder: null } } as BallEvent;
    for (const line of ['Wide, and he misses the pull.', 'Too full and wide.']) expect(isGrounded(line, wide), line).toBe(false);
  });
  // Both seen live: "Gokhale manages a single to keep the strike", and a bowler sharing a run.
  it('knows who bats and who faces next', () => {
    const single = ball('single');
    expect(isGrounded('A single to keep the strike.', single)).toBe(false);
    expect(isGrounded('A single to keep the strike.', { ...single, overComplete: true })).toBe(true);
    expect(isGrounded('A single to rotate the strike.', single)).toBe(true);
    expect(isGrounded('Two of them, and he keeps the strike.', ball('two'))).toBe(true);
    expect(isGrounded(`${single.bowler} and ${single.striker} complete a single.`, single)).toBe(false);
    expect(isGrounded(`Nothing comes from ${single.bowler} facing ${single.striker}.`, single)).toBe(false);
    expect(isGrounded(`${single.striker} faces ${single.bowler} and takes a single.`, single)).toBe(true);
    expect(isGrounded(`${single.bowler} runs in, and it is worked away.`, single)).toBe(true);
  });
  it('keeps the line least like the recent ones, names aside', () => {
    const heard = ['Rao pushes it away for a single.', 'Tight from Naidu, no run there.'];
    expect(freshest(['Teja pushes it away for a single.', 'Off they go for one.'], heard)).toBe('Off they go for one.');
    expect(freshest(['Teja pushes it away for a single.'], heard)).toBe('Teja pushes it away for a single.');
    expect(freshest([], heard)).toBeNull();
  });
  // Seen live: 58 of 100 lines opened with a player's name, most of them "<fielder> fields at <place>".
  it('prefers a line that does not open with a name when recent ones did', () => {
    const fielded = 'Rane gathers the pull at mid-on.';
    const heard = ['Goud fields a cut shot at gully.', 'More collects the push at cover.', 'Tidy, and no run comes of it.'];
    expect(freshest([fielded, 'Tidy enough, no way through for them.'], heard)).toBe('Tidy enough, no way through for them.');
    expect(freshest([fielded, 'Tidy enough, no way through for them.'], heard.slice(2))).toBe(fielded);
  });
  // Seen live: "Bat, ball, run." eleven times in 270 balls, with another name in it each time.
  it('does not bring the same sentence back with other names in it for sixty balls', async () => {
    const balls = lookAhead(newMatch(TEAMS, 20), 'patterns', 'demo', 340);
    const given = await linesToReword(balls, []);
    const last = new Map<string, number>();
    const soon = given.filter(([line], i) => {
      const { bowler, striker, play, wicket } = balls[i]!;
      const names = [bowler, striker, play?.fielder, wicket?.fielder, wicket?.batter].flatMap((n) => n?.split(' ').at(-1) ?? []);
      const pattern = [...names, play?.place ?? '-'].reduce((l, word) => l.replaceAll(word, '_'), line);
      const before = last.get(pattern);
      last.set(pattern, i);
      return before !== undefined && i - before <= 60;
    });
    expect(soon.length).toBeLessThan(5);
  }, 30_000);
  // An untrue written line would be worse than an untrue AI line, because nothing checks it later.
  it('has a written line for every ball that passes the same checks as the AI, and seldom repeats one', () => {
    const balls = lookAhead(newMatch(TEAMS, 20), 'templates', 'demo', 3000);
    const said: string[] = [];
    for (const b of balls) {
      const line = templateLine(b, said.slice(-60));
      expect(isGrounded(line, b) && isWorthSaying(line, b), `${line} ${JSON.stringify(b)}`).toBe(true);
      said.push(line);
    }
    const repeats = said.filter((line, n) => said.slice(Math.max(0, n - 30), n).includes(line));
    expect(repeats.length / said.length).toBeLessThan(0.01);
  }, 30_000);
  // The part in [brackets] is the AI's to say. What a four, a six or a wicket needs, and the shot, stay in the part that is ours.
  it('marks one part of every written line, where any words of that kind would fit', () => {
    for (const line of [...Object.values(VOICE).flat(), ...SPECIAL.flatMap((s) => s.lines)]) {
      expect(line).toMatch(/^[^[\]]*\[[^[\]]+\][^[\]]*$/);
      expect(line, 'the AI may need "an" where we wrote "a"').not.toMatch(/\b(a|an) \[/i);
      const ours = line.replace(/\[.+\]/, '');
      if (/^(FOUR|SIX|OUT)!/.test(line)) expect(ours, line).toContain('{B}');
      expect(line.match(/\[(.+)\]/)![1], line).not.toMatch(/\{(hits|Hit|L)\}/);
      if (/\{[BWF]\}/.test(line)) expect(ours, 'without its only name a line could be about anyone').toMatch(/\{[BWF]\}/);
      expect(line, 'the AI may say "there is no easy runs"').not.toMatch(/\bthere (is|was) \[/);
    }
    for (const b of lookAhead(newMatch(TEAMS, 20), 'marks', 'demo', 300)) for (const line of voiceLines(b)) expect(line).not.toMatch(/[[\]]/);
  });
  it('refuses a written line only on a no-ball', () => {
    for (const b of lookAhead(newMatch(TEAMS, 20), 'voice', 'demo', 3000).filter((x) => x.extraType !== 'noball')) {
      for (const line of voiceLines(b)) {
        // One line speaks of getting off strike, which is not so when the over ends too.
        if (!(b.overComplete && line.includes('off strike'))) expect(isGrounded(line, b) && isWorthSaying(line, b), line).toBe(true);
      }
    }
  }, 30_000);
  it('does not let a fielded ball sound like a catch', () => {
    const fielder = TEAMS[1].players[2]!;
    const dot = { ...ball('dot'), play: { length: 'short', shot: 'pull', place: 'mid-wicket', fielder } } as BallEvent;
    for (const line of [`${fielder} holds onto this pull.`, `${fielder} snares the pull shot.`, `Pulled into the hands of ${fielder}.`, `${fielder} grabs it.`]) {
      expect(isGrounded(line, dot), line).toBe(false);
    }
    expect(isGrounded(`Pulled, and ${fielder} stops it.`, dot)).toBe(true);
    const caught = { ...dot, wicket: { kind: 'caught', batter: striker, fielder } } as BallEvent;
    expect(isGrounded(`OUT! Straight into the hands of ${fielder}.`, caught)).toBe(true);
  });
  // Both seen live, on a ball with no run and a ball with one off the bat.
  it('checks byes and a single run', () => {
    expect(isGrounded('One leg-bye added to the score.', ball('dot'))).toBe(false);
    expect(isGrounded('Byes conceded as it races past everyone.', ball('single'))).toBe(false);
    expect(isGrounded('Pulled away to pick up a run.', { ...ball('dot'), play: { length: 'short', shot: 'pull', place: 'mid-wicket', fielder: null } } as BallEvent)).toBe(false);
    expect(isGrounded('A leg-bye.', { ...ball('dot'), extraType: 'legbye', extraRuns: 1, totalRuns: 1 } as BallEvent)).toBe(true);
    expect(isGrounded('They pick up a run.', ball('single'))).toBe(true);
    expect(isGrounded('Stopped, to deny a run.', ball('dot'))).toBe(true);
  });
  // Seen live: Merchant had already faced three balls.
  it('does not call anyone a new batter, and only a no-ball is overstepped', () => {
    expect(isGrounded('Straight at the new batter, who keeps it out.', ball('dot'))).toBe(false);
    expect(isGrounded('He oversteps, and that costs one.', { ...ball('dot'), extraType: 'noball', extraRuns: 1, totalRuns: 1 } as BallEvent)).toBe(true);
  });
  // All seen live on 25 December, after the AI was asked for "short" and "full" lines.
  it('refuses a stub, a line that reads out the whole row, and a big ball that goes unsaid', () => {
    const single = { ...ball('single'), play: { length: 'short', shot: 'cut', place: 'deep point', fielder: TEAMS[1].players[2]! } } as BallEvent;
    for (const line of ['Brief ball.', 'Brief pitch.', 'Pointwards.', 'Coverwards.', 'Shot pierced.', 'Cut away.', 'Toward point.', 'Swept hard.',
      'The bowler sends down a good length ball that is swept to square leg, with a fielder stopping it for one run.',
    ]) expect(isWorthSaying(line, single), line).toBe(false);
    expect(isWorthSaying('Cut away to deep point for a single.', single)).toBe(true);
    for (const [outcome, dull, good] of [
      ['four', 'Away it races past deep square leg.', `FOUR! Away it races past deep square leg, and ${surname} is away.`],
      ['six', 'A good length ball, and a clean hit.', `SIX! A clean hit from ${surname}, right out of reach.`],
      ['wicket', 'A big moment in this match, surely.', `OUT! ${surname} has to go, and that is a big moment.`],
    ] as const) {
      expect(isWorthSaying(dull, ball(outcome)), dull).toBe(false);
      expect(isWorthSaying(good, ball(outcome)), good).toBe(true);
    }
    expect(isWorthSaying('That is a wide.', ball('wide'))).toBe(true); // there is little more to say about one
    expect(isWorthSaying('Wide.', ball('wide'))).toBe(false);
  });
  it('refuses words the ball data never says, seen live in the same batch', () => {
    for (const line of [`${ball('dot').bowler} steams in, and no run comes.`, 'A brief ball, and nothing comes of it.', 'Pushed coverwards, and nothing comes of it.', 'Maximus! What a hit that is.', 'Nothing comes of it [about the shot].']) {
      expect(isGrounded(line, ball('dot')), line).toBe(false);
    }
    expect(isGrounded('Pushed away towards the fielder, and no run.', ball('dot'))).toBe(true);
  });
  // Every line here was read on the live site or in a trial run.
  it('refuses made-up detail and odd endings, and keeps the plain truth', () => {
    const single = { ...ball('single'), play: { length: 'short', shot: 'cut', place: 'point', fielder: TEAMS[1].players[3]! } } as BallEvent;
    for (const line of ['One run taken after the fielder dives.', 'They hurry through for one after a late cut.', 'A single taken as the bowler offers width.', 'Another cut to point for a single.',
      'One run earned, a good result for batting.', 'A cut into the corner brings one run.', 'A cut to point that finds nobody at all.', 'A pair of runs from a cut to point.', 'One run off that sharp cut past fine.',
      'A single cut to point off a short.', 'The result is one run off the cut.', 'A short ball cut for the win.']) {
      expect(isGrounded(line, single), line).toBe(false);
    }
    for (const line of ['Cut to point, and they take one.', 'Quick work in the ring keeps them to a single.', 'Just the one run off that cut.']) expect(isGrounded(line, single), line).toBe(true);
    const caught = { ...ball('wicket'), wicket: { kind: 'caught', batter: single.striker, fielder: null } } as BallEvent;
    expect(isGrounded('OUT! Caught in the outfield for one.', caught)).toBe(false);
    expect(isGrounded('A run chase needs more than that.', { ...ball('dot'), innings: 1 })).toBe(false);
  });
  // All but the last were accepted from the real AI in the trial run of 25 Dec, 2:20 PM.
  it('refuses a wrong shot, a bowler who fields, and wording nobody says', () => {
    const cut = { ...ball('single'), play: { length: 'short', shot: 'cut', place: 'point', fielder: TEAMS[1].players[3]! } } as BallEvent;
    for (const line of ['A gentle push towards point brings up a comfortable single.', 'Cut to point, where the bowler quickly mops it up.', 'The fielder completes the fielding duties as a single is taken.',
      'Cut away off the toes to point for a single.', `${surname} helps it past a helpless fielder at point.`, 'That mistimed cut goes to point for a single.']) {
      expect(isGrounded(line, cut), line).toBe(false);
    }
    const drive = { ...ball('dot'), play: { length: 'full', shot: 'drive', place: 'mid-off', fielder: TEAMS[1].players[3]! } } as BallEvent;
    const bowler = drive.bowler.split(' ').at(-1)!;
    for (const line of [`${bowler} fires it in at mid-off, and the drive is stopped.`, `${surname} drives it straight to mid-off for no score.`, 'Collected cleanly, meaning the drive yields zero reward.']) {
      expect(isGrounded(line, drive), line).toBe(false);
    }
    for (const line of [`A full ball from ${bowler}, pushed firmly to mid-off, and no run comes.`, `${bowler} bowls a full one that is driven straight to mid-off.`, 'The bowler is happy to see that drive go to mid-off.']) {
      expect(isGrounded(line, drive), line).toBe(true);
    }
  });
  // Accepted from the real AI in later trials on 25 Dec. The good ones are from the version chosen.
  it('refuses a report, and keeps what a commentator would say', () => {
    const flick = { ...ball('single'), play: { length: 'good length', shot: 'flick', place: 'mid-wicket', fielder: TEAMS[1].players[3]! } } as BallEvent;
    for (const line of ['This one is a good length ball flicked for one.', 'Flicked to mid-wicket by the batter once.', 'Flicking it towards mid-wicket for an easy single.', 'Flicked into the mid-wicket region for a single.', 'A flick to mid-wicket, resulting in a single.']) {
      expect(isGrounded(line, flick) && isWorthSaying(line, flick), line).toBe(false);
    }
    for (const line of [`A neat little wristy shot from ${surname} picks up a comfortable single.`, 'They have to be content with just one after the flick to mid-wicket.', `${flick.bowler.split(' ').at(-1)} is on a good length, and ${surname} flicks it away for one.`]) {
      expect(isGrounded(line, flick) && isWorthSaying(line, flick), line).toBe(true);
    }
    const four = { ...ball('four'), play: { length: 'full', shot: 'flick', place: 'fine leg', fielder: null } } as BallEvent;
    expect(isGrounded('FOUR! Full and swinging away, whipped past fine leg.', four)).toBe(false);
    expect(isGrounded('A wide offering that does not count towards the tally.', ball('wide'))).toBe(false);
  });
  // The AI copies the examples closely, so each must itself be a line we would accept.
  it('gives the AI only examples that pass every check', () => {
    const prompt = buildPrompt([], [], new Map());
    for (const { b, given, ways } of EXAMPLES) {
      for (const line of given) expect(markedLines(b)).toContain(line);
      for (const words of ways.flat()) expect(prompt).toContain(words);
      expect(linesFrom(ways, given, b).filter(({ ok }) => ok)).toHaveLength(6);
    }
  });
  it('puts the words of the AI into the line, with the capital and the full stop of the words they replace', () => {
    const b = { ...ball('single'), bowler: 'Karthik Rao' };
    for (const [line, words, whole] of [
      ['[No drama there.] Rane hits, and that is one.', 'easy as you like', 'Easy as you like. Rane hits, and that is one.'],
      ['Rane hits it, and [that is one more].', 'Off he goes for one!', 'Rane hits it, and off he goes for one.'],
      ['Rane hits it, and [that is one more].', 'Rao can only watch', 'Rane hits it, and Rao can only watch.'],
      ['One will do. [Great legs!]', '"what a run"', 'One will do. What a run!'],
      ['One will do. [Great legs!]', 'Well run.', 'One will do. Well run.'],
    ] as const) expect(fill(line, words, b)).toBe(whole);
    for (const same of ['Great legs!', 'great legs', '[Great legs!]', '', '...']) expect(fill('One will do. [Great legs!]', same, b)).toBeNull();
    expect(fill('No-ball, and 1 run off the bat.', 'what a run', b), 'a line with nothing marked').toBeNull();
  });

  it('refuses words that say more than the ball data, or the opposite', () => {
    const four = { ...ball('single'), batRuns: 4, totalRuns: 4 };
    const six = { ...ball('single'), batRuns: 6, totalRuns: 6 };
    const caught = { ...ball('single'), batRuns: 0, totalRuns: 0, wicket: { kind: 'caught', batter: four.striker, fielder: 'Karthik Rao' } } as BallEvent;
    for (const [b, line] of [
      [six, `SIX! ${surname} hits it, and that is along the ground!`],
      [four, `FOUR! ${surname} hits it, and that is miles over the rope!`],
      [ball('single'), `One to ${surname}, and he gets away with it.`],
      [ball('single'), `One to ${surname}, and the fielder fumbles it.`],
      [ball('single'), `One to ${surname}, and he turns down the second.`],
      [ball('single'), `One to ${surname}, who heads back for one more.`],
      [ball('single'), `That needed a proper block, and ${surname} put it away.`],
      [ball('single'), `One to ${surname}, up in the air and safe.`],
      [caught, `OUT! ${surname} is caught by Rao, and he is given not out.`],
      [caught, `OUT! ${surname} is caught by Rao, and what a stunner that is.`],
      [caught, `OUT! ${surname} is caught by Rao, off the glove.`],
    ] as const) expect(isGrounded(line, b), line).toBe(false);
    for (const [b, line] of [
      [six, `SIX! ${surname} hits it, and that is miles over the rope!`],
      [four, `FOUR! ${surname} hits it along the ground, and what a stunner that is.`],
      [four, `FOUR! That was there to be hit, and ${surname} puts it away.`],
      [caught, `OUT! It hangs in the air for an age, and ${surname} is caught.`],
    ] as const) expect(isGrounded(line, b), line).toBe(true);
  });

  it('takes out what the AI repeats of the line around its words, up to the whole line', () => {
    const b = { ...ball('single'), striker: 'Ishaan Rane' };
    for (const [line, words, whole] of [
      ['Wide! Rane [is trying too hard there].', 'Wide! Rane needs to calm down.', 'Wide! Rane needs to calm down.'],
      ['Wide! Rane [is trying too hard there].', 'Wide! Rane [needs to calm down].', 'Wide! Rane needs to calm down.'],
      ['That was the one, and he [puts it away in style].', 'he cracks it', 'That was the one, and he cracks it.'],
      ['FOUR! From Rane, and that is [a beauty].', 'that is a peach', 'FOUR! From Rane, and that is a peach.'],
      ['Dead bat, and it [rolls away gently] to Rane at mid-off.', 'trickles off to', 'Dead bat, and it trickles off to Rane at mid-off.'],
      ['[The door is shut], says Rane. Blocked neatly.', 'Nobody gets in, says Rane.', 'Nobody gets in, says Rane. Blocked neatly.'],
      ['[A coach would love that.] Rane blocks it.', 'Straight out of the book. Rane blocks it.', 'Straight out of the book. Rane blocks it.'],
      // The same word on both sides of a full stop is no repeat
      ['[A coach would love that.] Rane blocks it.', 'Good stuff from Rane.', 'Good stuff from Rane. Rane blocks it.'],
      ['Bat, ball, run. [No fuss at all.]', 'Run after run!', 'Bat, ball, run. Run after run!'],
    ] as const) expect(fill(line, words, b)).toBe(whole);
    expect(fill('Wide! Rane [is trying too hard there].', 'Wide! Rane is trying too hard there.', b)).toBeNull();
  });

  it('puts words only where the same kind of words stood', () => {
    const b = { ...ball('single'), striker: 'Ishaan Rane' };
    // Read in the lines of a free model run here. Each is good English until it is put in the line.
    expect(fill('FOUR! [Do not blink!] That is class from Rane.', 'is in the bag', b)).toBeNull();
    expect(fill('FOUR! You could hear Rane hit that [from the car park].', 'is on his way', b)).toBeNull();
    expect(fill('FOUR! Rane [knows it].', 'he saw that early', b)).toBeNull();
    expect(fill('FOUR! Rane [knows it].', 'the best shot of all', b)).toBeNull();
    expect(fill('FOUR! Rane [knows it].', 'loving every bit of it', b)).toBeNull();
    expect(fill('FOUR! From Rane, and that is [a beauty].', 'he hit a peach', b)).toBeNull();
    expect(fill('FOUR! From Rane, and that is [a beauty].', 'was a peach', b)).toBeNull();
    expect(fill('FOUR! From Rane, and that is [a beauty].', 'comes off the middle', b)).toBeNull();
    expect(fill('FOUR! You could hear Rane hit that [from the car park].', 'sends it past them', b)).toBeNull();
    expect(fill('Rane hits it, and they [run anyway].', 'walks back', b)).toBeNull();
    expect(fill('Rane hits it, and nobody [is chasing].', 'no chance', b)).toBeNull();

    expect(fill('FOUR! [Do not blink!] That is class from Rane.', 'did you see that?', b)).toBe('FOUR! Did you see that? That is class from Rane.');
    expect(fill('FOUR! You could hear Rane hit that [from the car park].', 'in the next town', b)).toBe('FOUR! You could hear Rane hit that in the next town.');
    expect(fill('FOUR! Rane [knows it].', 'is already smiling', b)).toBe('FOUR! Rane is already smiling.');
    expect(fill('FOUR! From Rane, and that is [a beauty].', 'that', b)).toBe('FOUR! From Rane, and that is that.');
    expect(fill('Rane hits it, and they [run anyway].', 'cross in no time', b)).toBe('Rane hits it, and they cross in no time.');
  });
  // Written by the real AI in the trial before the deploy of 26 Dec, and read on the live site after it.
  it('refuses words that break the line, and keeps those that sound right', () => {
    const b = { ...ball('single'), striker: 'Imran Baig', bowler: 'Tarun Naidu', play: { length: 'full', shot: 'drive', place: 'cover', fielder: 'Kabir Merchant' } } as BallEvent;
    for (const [line, words] of [
      ['Driven to cover, and Merchant [is standing right there]. No run.', 'no freebies on offer'],
      ['SIX! Baig has no time for running, so he [clears the rope instead].', 'has no time for running'],
      ['They think about running, take one look at Merchant, and [stay put].', 'halts their charge'],
      ['He knew there was one there [as soon as he hit it]. Well judged, Baig.', 'capitalised instantly'],
      ['Wide called, and Naidu [has no complaints].', 'wide signaled by the umpire'],
      ['Wide called, and Naidu [has no complaints].', 'knows it was wide'],
      ['SIX! Pick that one up on your way home! [What a hit] from Baig.', 'Retrieve that from outside the ground'],
      ['Plenty of power from Baig, not much luck. Merchant [is in the way] at cover.', 'struck hard, no fortune'],
      ['Smart batting from Baig. He sees the single, and he [takes it].', 'spotted the chance'],
      ['Baig lets it through [with barely a look].', 'ignoring it completely'],
      ['[That will do nicely] for Baig. One run, no risk.', "Won't be complaining"],
      ['SIX! Baig winds up, lets go, and the ball [is not coming back].', 'kiss that one away'],
      ['Quick call, quick legs, and they [have pinched one] to Merchant.', 'panted his way across'],
      ['Well run! Merchant was closing in at cover, but they [had it covered].', 'was always worth a single'],
      ['Well run! Merchant was closing in at cover, but they [had it covered].', 'has it covered'],
      ['Good talking from both of them, and Baig [has a single] to cover.', 'were never in trouble'],
      ['FOUR! Where was the gap? Baig saw it, and nobody else [had a clue].', 'saw coming'],
      ['FOUR! What a clean strike. Baig [hardly seemed to try].', 'pure class'],
      ['Great shot, wrong place! Merchant [does not have to move] at cover.', 'seemed to be racing away'],
      ['Good talking from both of them, and Baig [has a single] to cover.', 'well played all round'],
      ['[That will do nicely] for Baig. One run, no risk.', 'Pinches a clever run'],
      ['Nothing past Merchant at cover. Baig [will have to look elsewhere].', 'elsewhere'],
      ['FOUR! You could hear Baig hit that [from the car park].', 'launching it right off the premises'],
      ['It is only one, but Baig [will not mind].', 'yes please'],
      ['Solid as you like from Baig. Blocked to cover, and [that is that].', 'Pasha wins that one'], // not a player of this ball
      ['[The door is shut.] Baig blocks it neatly to cover.', 'Baig shuts it down.'],
    ] as const) expect(fill(line, words, b), words).toBeNull();
    for (const [line, words] of [
      ['No shot from Baig, and that is [a sensible decision].', 'a proper leave'],
      ['FOUR! Where was the gap? Baig saw it, and nobody else [had a clue].', 'found the tiny window'],
      ['They think about running, take one look at Merchant, and [stay put].', "don't budge"],
      ['Single taken, and Baig can [have a breather].', 'put the feet up'],
      ['OUT! He had to clear Merchant, and he [did not]. Baig is caught at cover.', "didn't get enough"],
      ['They call, they stop, they go back. Merchant [was too quick] at cover.', 'moved like a flash'],
      ['Nothing past Merchant at cover. Baig [will have to look elsewhere].', 'has to try another way'],
      ['Well run! Merchant was closing in at cover, but they [had it covered].', 'were never in trouble'],
      ['Quick call, quick legs, and they [have pinched one] to Merchant.', 'pushed one through'],
      ['FOUR! What a clean strike. Baig [hardly seemed to try].', 'barely broke a sweat'],
      ['Just the single, with Merchant [standing guard] at cover.', 'on patrol'],
      ['Just the single, with Merchant [standing guard] at cover.', 'covering the grass'],
      ['He knew there was one there [as soon as he hit it]. Well judged, Baig.', 'instantly'],
      ['OUT! [Safe as houses] at cover! Merchant takes the catch, and Baig is furious with himself.', 'As safe as a church'],
      ['Naidu keeps knocking, and Baig [keeps blocking].', 'just keeps defending'],
      ['[A coach would love that.] Baig blocks it, head right over the ball.', 'Textbook cricket right there.'],
      ['Solid as you like from Baig. Blocked to cover, and [that is that].', 'Naidu goes back to think'],
      ['Good ball from Naidu, and [an even better answer] from Baig.', 'a good reply'],
      ['Lovely drive from Baig, but Merchant at cover [has read it all the way].', 'intercepted it cleanly'],
      ['It is only one, but Baig [will not mind].', "won’t lose any sleep"],
    ] as const) expect(fill(line, words, b), words).toBe(line.replace(/\[.+\]/, words.replace('’', "'")));
  });
  // Every line the live site got wrong on 26 December, with the words the AI gave, and what it said well with the same lines.
  it('refuses "nobody else had no idea" and other lines that came out broken on the live site', () => {
    const at = (batRuns: number) => ({ ...ball('single'), batRuns, totalRuns: batRuns, striker: 'Imran Baig', bowler: 'Tarun Naidu', play: { length: 'full', shot: batRuns ? 'drive' : 'defend', place: 'long on', fielder: 'Kabir Merchant' } }) as BallEvent;
    const reads = (line: string, words: string, b: BallEvent) => linesFrom([[words]], [line, line], b).filter((x) => x.ok).map((x) => x.line);
    for (const [runs, line, words] of [
      [4, 'FOUR! Where was the gap? Baig saw it, and nobody else [had a clue].', 'had no idea'],
      [2, 'Merchant gets it in from long on, but the second [was never in danger].', 'was ever in doubt'],
      [2, 'Driven towards long on, and two [was always on].', 'always seemed like a pair'],
      [2, '[They never stopped running.] Baig has two to long on.', 'Adds a brace.'],
      [2, 'Not quite enough on it to reach the fence, but Baig [has two for it].', 'has a pair for his efforts'],
      [2, 'Lovely placement from Baig, and that is [a couple all day long].', 'a natural brace'],
      [1, 'A single to long on. [They will take that all day.]', 'Heads back to mark.'],
      [1, '[He does not need to smash it.] Baig takes a single to long on.', 'Finds a neat little gap.'],
      [1, 'A little bit of thought, a little bit of timing, and Baig [has a single].', 'secures his single'],
      [0, 'That needed a proper block, and Baig [gave it one].', 'executed that nicely'],
      // Said in the hour after, when 482 more were read. The last two are not true either: no extra was bowled, and the batter had hit a four.
      [0, '[There is no need to play at that.] Baig knows it.', 'Recognises the danger.'],
      [4, 'FOUR! [Nobody is catching up with that one.] Baig hits it like a dream.', 'Cracks it into the distance.'],
      [1, '[He does not need to smash it.] Baig takes a single to long on.', "Doesn't have to bash it."],
      [1, '[The scoreboard keeps ticking.] A single from Baig to long on.', 'Takes the one.'],
      [1, 'Merchant throws it in from long on, but Baig [had time to spare].', 'was easy'],
      [1, 'Naidu looks happy enough with that, and Baig [looks even happier].', 'is pleased with that'],
      [4, 'FOUR! [You can stop running, lads.] Baig drives it past long on, and it is gone.', 'It is gone.'],
      [1, 'Just a turn of the wrists from Baig, and that is [one more].', 'an extra'],
      [4, 'FOUR! Naidu tries his luck, and Baig [sends the bill].', 'pays the penalty'],
      // Read on the live site on 26 Dec, 5:50 PM.
      [4, 'FOUR! [Oh, that is a beautiful shot] from Baig.', 'He means business'],
      [1, 'Straight to Merchant at long on, and still they [steal a single]. Cheeky!', 'simple runs'],
      [1, 'It will not make the highlights, but Baig [will take it].', 'will gladly take'],
      [1, 'Bat, ball, run. Baig [is making this look simple].', 'makes chess look hard'],
      [1, 'Bat, ball, run. Baig makes it look [simple].', 'hard'],
      [1, 'That is the way to do it. Baig finds long on, and that is [an easy single].', "it's a walk in the park"],
    ] as const) expect(reads(line, words, at(runs)), words).toEqual([]);
    for (const [runs, line, words, whole] of [
      [4, 'FOUR! Where was the gap? Baig [saw it before anybody else].', 'spotted it in a flash', 'FOUR! Where was the gap? Baig spotted it in a flash.'],
      [4, 'FOUR! Baig [is seeing it as big as a melon]. Past long on it goes.', 'has his eye in', 'FOUR! Baig has his eye in. Past long on it goes.'],
      [2, 'Merchant gets it in from long on, but Baig [was home long ago].', 'is already back', 'Merchant gets it in from long on, but Baig is already back.'],
      [2, 'Driven towards long on, and Baig [always had two in mind].', 'never thought of stopping at one', 'Driven towards long on, and Baig never thought of stopping at one.'],
      [2, 'Good running! Merchant is a long way from it, and nobody [is stopping them].', 'is getting near them', 'Good running! Merchant is a long way from it, and nobody is getting near them.'],
      [1, 'It was never going past Merchant, but Baig [takes the single anyway].', 'has no trouble with one', 'It was never going past Merchant, but Baig has no trouble with one.'],
      [1, 'A single to long on. [They will take that all day.]', 'Looks easy when he does it.', 'A single to long on. Looks easy when he does it.'],
      [1, 'Nicely done by Naidu, nicely done by Baig, and they [do it all over].', 'start all over', 'Nicely done by Naidu, nicely done by Baig, and they start all over.'],
      [2, '[They never stopped running.] Baig has two to long on.', 'Legs working overtime.', 'Legs working overtime. Baig has two to long on.'],
      [4, 'FOUR! [Oh, that is a beautiful shot] from Baig.', 'That is a message', 'FOUR! That is a message from Baig.'],
      [1, 'Baig trusts his partner, runs hard, and is home [in good time].', 'with time to spare', 'Baig trusts his partner, runs hard, and is home with time to spare.'],
      [0, 'No fuss from Baig, just a calm block, and Naidu [has to try something else].', 'has another think', 'No fuss from Baig, just a calm block, and Naidu has another think.'],
    ] as const) expect(reads(line, words, at(runs)), words).toEqual([whole]);
  });
  it('takes the freshest line that is new and true, and none when the AI has only the old words or slips', () => {
    const single = ball('single');
    const given: [string, string] = [`${surname} gets one for that, and [it was worth every bit of it].`, `[That will do nicely] for ${surname}. One run, no risk.`];
    const pick = (line: string[], other: string[], heard: string[] = []) => pickLine([line, other], given, single, heard);
    expect(pick(['he has earned it'], [])).toBe(`${surname} gets one for that, and he has earned it.`);
    expect(pick(['he has earned it'], ['Job done'], [`${surname} gets one for that, and he has earned it.`])).toBe(`Job done for ${surname}. One run, no risk.`);
    expect(pick(['it was worth every bit of it', 'that is four more', 'he says says thanks'], ['That will do nicely'])).toBeNull();
  });
  // Accepted from the real AI in the trial of 25 Dec, 4:44 PM.
  it('refuses made-up detail about the bat and the ball', () => {
    const flick = { ...ball('single'), play: { length: 'full', shot: 'flick', place: 'fine leg', fielder: TEAMS[1].players[3]! } } as BallEvent;
    for (const line of [`Full on the pads, and ${surname} takes a single.`, `${surname} rocks back and takes a single.`, 'He fires in a full one, and they take a single.', 'He loses his line, and they take a single.']) {
      expect(isGrounded(line, flick), line).toBe(false);
    }
    expect(isGrounded(`SIX! ${surname} has sent it into the tiers.`, ball('six'))).toBe(false);
    expect(isGrounded(`${surname} gets off strike with a single.`, flick)).toBe(true);
    expect(isGrounded(`${surname} gets off strike with a single.`, { ...flick, overComplete: true })).toBe(false);
  });
  // Read on the live site on 25 Dec, 3:17 PM, among 90 lines that were otherwise true and natural.
  it('refuses padding and a place cut short at the end of a line', () => {
    const sweep = { ...ball('single'), play: { length: 'good length', shot: 'sweep', place: 'deep square leg', fielder: TEAMS[1].players[3]! } } as BallEvent;
    const fielder = TEAMS[1].players[3]!.split(' ').at(-1)!;
    for (const line of ['They rotate the strike with a neat sweep down to the deep square.', `${surname} sweeps it away and gets the single tonight folks.`, `${fielder} stops that sweep quite easily indeed.`,
      'Wonderful wrist work to beat the field down at fine.', `${surname} sweeps it straight to the waiting ${fielder} fielder.`, 'That sweep adds a single to total.']) {
      expect(isGrounded(line, sweep), line).toBe(false);
    }
    for (const line of ['They rotate the strike with a neat sweep down to deep square leg.', 'The fielder at deep square leg keeps them to one.']) expect(isGrounded(line, sweep), line).toBe(true);
  });
  // From the verify thread's reading of 235 live lines on 25 Dec.
  it('refuses stiff wording, an opinion of the shot and a claim about who has the strike', () => {
    const drive = { ...ball('single'), play: { length: 'full', shot: 'drive', place: 'long off', fielder: TEAMS[1].players[3]! } } as BallEvent;
    const good = (line: string) => isGrounded(line, drive) && isWorthSaying(line, drive);
    for (const line of [`${surname} drives it to the long off for a single.`, 'They take one easy single after that drive.', 'Driven to long off for one single run.', 'They get the strike back by running a single.',
      'That bad shot still brings them a single.', 'A quick single there for the side.', 'The square fielder keeps them to a single.', 'They meet in the middle after a quick single.']) {
      expect(good(line), line).toBe(false);
    }
    for (const line of [`${surname} drives it to long off for a single.`, 'The long off fielder keeps them to just a single.', 'They stroll through for a comfortable single.']) expect(good(line), line).toBe(true);
    expect(isWorthSaying('Rao stops it to keep them to zero runs.', ball('dot'))).toBe(false);
  });
  it('takes the other line when one was said long ago, and does not keep opening with the same word', () => {
    const line = 'Good running between the wickets brings them the single.';
    const other = 'Nothing much there, but they pick up the single.';
    expect(freshest([line, other], [line, ...Array<string>(80).fill('Tidy work, no run.')])).toBe(other);
    const heard = ['They stroll through for the single.', 'They push hard and get it.', 'Tidy, and no run comes of it.'];
    expect(freshest(['They come back quickly for one.', 'Off he goes for a quick one.'], heard)).toBe('Off he goes for a quick one.');
  });
  // A strict reading of the live feed on 25 Dec: 428 of 445 lines had 12 or 13 words, and 19 of 84 fours and sixes named nobody.
  it('names the batter on a four, a six and a wicket', () => {
    for (const [outcome, line] of [['four', 'FOUR! That was hit with precision and it races away.'], ['six', 'SIX! That is a big hit, right into the stands.'], ['wicket', 'OUT! He has to go, and that is a big moment.']] as const) {
      expect(isWorthSaying(line, ball(outcome)), line).toBe(false);
      expect(isWorthSaying(line.replace(/That|He/, surname), ball(outcome)), line).toBe(true);
    }
  });
  it('refuses an ending cut short', () => {
    const drive = { ...ball('single'), play: { length: 'good length', shot: 'drive', place: 'long on', fielder: TEAMS[1].players[3]! } } as BallEvent;
    for (const line of [`${surname} drives that good length ball to long.`, `${surname} drives it to mid for a single.`]) expect(isGrounded(line, drive), line).toBe(false);
    expect(isGrounded(`${surname} drives it to long on, and it has gone a long way for a single.`, drive)).toBe(true);
    const lbw = { ...ball('wicket'), wicket: { kind: 'lbw', batter: ball('wicket').striker, fielder: null }, play: { length: 'yorker', shot: null, place: null, fielder: null } } as BallEvent;
    for (const line of [`OUT! ${surname} is trapped right in front leg.`, `OUT! ${surname} is trapped, and goes back to pavilion.`]) expect(isGrounded(line, lbw), line).toBe(false);
    expect(isGrounded(`OUT! ${surname} is trapped right in front, and goes back to the pavilion.`, lbw)).toBe(true);
  });
  it('does not take the word "more" for the player More', () => {
    expect(isGrounded('Solid enough, and on we go once more.', ball('dot'))).toBe(true);
    expect(isGrounded('Solid enough from More, and on we go.', ball('dot'))).toBe(false);
  });
  it('refuses lines padded to a length', () => {
    for (const line of ['Defended back down the pitch now.', 'Kept out to the off side area', 'No run comes from it today.', `The batter ${surname} gets no run.`]) {
      expect(isGrounded(line, ball('dot')), line).toBe(false);
    }
    expect(isGrounded('No run.', ball('dot'))).toBe(true);
  });
  const stars = 'Dev Sawant top-scored with 62 off 40 balls | Vikram Yadav took 4 for 27';
  it.each([
    'Sawant carried them on his back, and Yadav made him work for it.',
    'You would pay to watch Dev Sawant bat like that.',
    'Yadav was simply too good for them.',
    'You cannot bowl to Sawant in that mood, and Yadav bowled his heart out.',
    'What a treat Sawant was today.',
  ])('takes praise in a summary: %s', (line) => expect(isPraise(line, stars)).toBe(true));
  it.each([
    ['a number, even the right one', 'Sawant led the way with 62 off 40.'],
    ['a number in words', 'Sawant hit twelve sixes and never looked back.'],
    ['a landmark', 'That was a half-century to remember from Sawant.'],
    ['a player who is not in the facts', 'Kabir Merchant was the pick of them.'],
    ['a name that is not in our teams', 'Sawant did it in the heat of Chennai.'],
    ['no player at all', 'That was a lovely thing to watch.'],
    ['who won', 'Sawant won it for them on his own.'],
    ['when it happened', 'Sawant was brilliant from start to finish.'],
    ['how it was done', 'Yadav got the ball to swing, and nobody could touch him.'],
    ['the rest of the team', 'The middle order fell apart around Sawant.'],
    ['whether he was out', 'Sawant was unbeaten, and he looked it.'],
    ['who got him out', 'Yadav dismissed Sawant with a beauty.'],
    ['what it did for the team', 'Sawant gave them the lead.'],
    ['how it compares', 'Sawant played the fastest knock of the season.'],
    ['how fast he scored', 'Sawant went at a run a ball.'],
    ['his other matches', 'Sawant is back in form.'],
    ['the opposite of praise', 'Yadav was hopeless, honestly.'],
    ['a batter who bowls', 'Yadav was superb, and Sawant bowled with real heart.'],
    ['a batter who takes wickets', 'Sawant took wickets for fun.'],
    ['a bowler who bats', 'Yadav batted like a dream.'],
  ])('refuses %s in a summary', (_why, line) => expect(isPraise(line, stars)).toBe(false));
});

it('summarises an innings from its balls', () => {
  const innings: ReturnType<typeof ball>[] = [];
  let s = newMatch(TEAMS, 2);
  const d = (batRuns: number): Delivery => ({ batRuns, extraType: null, extraRuns: 0, wicket: null });
  for (const x of [...Array(6).fill(d(4)), ...Array(5).fill(d(0)), { ...d(0), wicket: { kind: 'bowled', fielder: null } } as Delivery]) {
    const { event, next } = applyBall(s, 'demo', x);
    innings.push(event);
    s = next;
  }
  expect(summarise(innings)).toEqual({
    text: 'Mumbai Monsoons finished on 24/1 in 2.0 overs.',
    highlights: [
      `${striker} top-scored with 24 off 6 balls`,
      `${TEAMS[1].players[7]} took 1 for 0`,
      'Over 1 was the biggest, with 24 runs',
    ],
  });
});

describe('planner', () => {
  /** The rows of a prompt, each with its number and its two lines. */
  const rowsIn = (prompt: string) => [...prompt.split('BALLS\n')[1]!.matchAll(/^(\d+)\. .*\n  line: (.*)\n  other: (.*)$/gm)].map((m) => ({ n: Number(m[1]), given: [m[2]!, m[3]!] as const }));
  /** The marked words with one more, so they make a new line that is still true. */
  const reword = (line: string) => [`just ${/\[(.+)\]/.exec(line)![1]}`];
  /** The finished innings of a prompt, each with its number and its top scorer. */
  const inningsIn = (prompt: string) => [...prompt.split('FINISHED INNINGS\n')[1]!.matchAll(/^(\d+)\. (.+?) top-scored/gm)].map((m) => ({ n: Number(m[1]), name: m[2]! }));
  // Rewords every row it is given, and praises the top scorer of each innings.
  const helpful = () => fakeLlm((_job, prompt) => ({
    lines: rowsIn(prompt).map(({ n, given }) => ({ n, line: reword(given[0]), other: reword(given[1]) })),
    summaries: inningsIn(prompt).map(({ n, name }) => ({ n, ways: ['They hit twelve sixes.', `${name} was a joy to watch.`] })),
  }));
  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await resetDatabase();
    await seedDemoMatch(pool, 2);
  });
  afterAll(() => pool.end());

  it('knows the real next balls', async () => {
    const { rows: [m] } = await pool.query("SELECT state, seed FROM matches WHERE id = 'demo'");
    const planned = lookAhead(m.state, m.seed, 'demo', 60);
    for (let i = 0; i < 60; i++) await bowl(pool, 'demo', 99);
    expect(await ballsSince(pool, 'demo', 0)).toMatchObject(planned);
  });
  it('gives every ball an AI line and every innings an AI summary, from one call', async () => {
    await pool.query("UPDATE matches SET seed = 'one-call'"); // a fixed match, as one word more can make a line too long
    const { llm, calls } = helpful();
    await createPlanner(pool, llm, 'demo')();
    expect(calls).toHaveLength(1);
    for (let i = 0; i < 60; i++) await bowl(pool, 'demo', 99);
    const balls = await ballsSince(pool, 'demo', 0);
    expect(balls.every((b) => b.commentarySource === 'ai')).toBe(true);
    const { rows } = await pool.query('SELECT summary FROM innings_summaries');
    expect(rows.length).toBeGreaterThan(1);
    for (const { summary } of rows) {
      expect(summary.source).toBe('ai');
      expect(summary.highlights).toHaveLength(3);
      expect(summary.text).toMatch(/^(Mumbai Monsoons|Hyderabad Hawks) finished on \d+\/\d+ in [\d.]+ overs\..* was a joy to watch\.$/); // code's numbers, then the AI's words
    }
    expect((await getMatch(pool, 'demo'))!.latestSummary).toMatchObject({ source: 'ai' });
  });
  it('sums up an innings alone when the AI only offers numbers', async () => {
    const liar = fakeLlm((_job, prompt) => ({ lines: [], summaries: inningsIn(prompt).map(({ n, name }) => ({ n, ways: ['They hit twelve sixes.', `${name} made 99.`] })) }));
    await createPlanner(pool, liar.llm, 'demo')();
    for (let i = 0; i < 60; i++) await bowl(pool, 'demo', 99);
    const { rows } = await pool.query('SELECT summary FROM innings_summaries');
    expect(rows.length).toBeGreaterThan(1);
    for (const { summary } of rows) {
      expect(summary.source).toBe('template');
      expect(summary.text).not.toMatch(/sixes|made/);
    }
  });
  it('uses the template when an admin changes the future, then plans again', async () => {
    await createPlanner(pool, helpful().llm, 'demo')();
    const forced = await bowl(pool, 'demo', 99, 'six');
    // Unless the plan happened to have a six there too, the old line no longer fits.
    if (forced!.commentarySource === 'template') expect(voiceLines(forced!)).toContain(forced!.commentary);
    await bowl(pool, 'demo', 99, 'wicket');
    await createPlanner(pool, helpful().llm, 'demo')();
    expect((await bowl(pool, 'demo', 99))!.commentarySource).toBe('ai');
  });
  it('falls back to templates when the AI fails or invents things', async () => {
    const down = createPlanner(pool, fakeLlm(() => { throw new Error('429'); }).llm, 'demo');
    await down();
    await down(); // backs off quietly
    const heard: string[] = [];
    for (let i = 0; i < 30; i++) {
      const b = (await bowl(pool, 'demo', 99))!;
      expect(b.commentarySource).toBe('template');
      expect(b.commentary).toBe(templateLine(b, heard));
      heard.push(b.commentary);
    }
    const liar = fakeLlm(() => ({ lines: Array.from({ length: 200 }, (_, i) => ({ n: rowId(i), line: ['he reaches 100'], other: ['that is 7 in a row', 'swing beats him'] })), summaries: [] }));
    await createPlanner(pool, liar.llm, 'demo')();
    expect((await bowl(pool, 'demo', 99))!.commentarySource).toBe('template');
  });
  // Seen live: the AI skipped one row, and the next 80 lines each described the ball after their own.
  it('numbers the rows out of order, so a skipped row cannot shift the lines after it', () => {
    const ids = Array.from({ length: 200 }, (_, i) => rowId(i));
    expect(new Set(ids).size).toBe(200);
    expect(ids.some((id, i) => ids[i + 1] === id + 1)).toBe(false);
  });
  it('asks once more for a long run of refused lines, and only once', async () => {
    const lines = async () => (await pool.query("SELECT seq, line FROM commentary WHERE kind = 'ball' ORDER BY seq")).rows;
    // The first reply goes wrong after 100 balls, and in the second no line is true.
    await pool.query("UPDATE matches SET seed = 'asks-again'"); // a fixed match
    let good = 100;
    const slipping = fakeLlm((_job, prompt) => ({
      lines: rowsIn(prompt).map(({ n, given }, i) => ({ n, line: i < good ? reword(given[0]) : ['he reaches 100'], other: i < good ? reword(given[1]) : ['that is 7 in a row'] })),
      summaries: [],
    }));
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const tick = createPlanner(pool, slipping.llm, 'demo');
      await tick();
      expect(await lines()).toHaveLength(100); // the refused run is not saved, so it is still missing
      for (let i = 0; i < 50; i++) await bowl(pool, 'demo', 99);
      good = 0;
      vi.setSystemTime(Date.now() + 61_000);
      await tick();
      expect(slipping.calls).toHaveLength(2);
      const after = await lines();
      expect(after).toHaveLength(150); // 101 to 200 are now saved with no line, and only 201 to 250 are asked for again
      expect(after.at(-1)).toMatchObject({ seq: '200', line: null });
    } finally {
      vi.useRealTimers();
    }
  });
  it('shows a written line when the AI has nothing to say or only the old words', async () => {
    const answering = (say: (line: string) => string[]) => fakeLlm((_job, prompt) => ({
      lines: rowsIn(prompt).map(({ n, given }) => ({ n, line: say(given[0]), other: say(given[1]) })), summaries: [],
    })).llm;
    const sources = async () => (await Promise.all(Array.from({ length: 10 }, () => bowl(pool, 'demo', 99)))).map((b) => b!.commentarySource);
    await pool.query("UPDATE matches SET seed = 'stubs'");
    for (const [say, source] of [[() => [], 'template'], [(line) => [/\[(.+)\]/.exec(line)![1]!], 'template'], [(line) => ['', ...reword(line)], 'ai']] as [Parameters<typeof answering>[0], string][]) {
      await pool.query('DELETE FROM commentary');
      await createPlanner(pool, answering(say), 'demo')();
      expect(await sources()).toEqual(Array(10).fill(source));
    }
  });
  // Found on a private copy: 24 of 25 early repeats came just after an innings or a match had begun.
  it('remembers what was said before the innings break', async () => {
    const shape = (b: LiveBall) => [b.striker, b.bowler, b.play!.fielder, b.wicket?.batter].reduce<string>((text, name) => (name ? text.replaceAll(name.split(' ').at(-1)!, '*') : text), b.commentary);
    await pool.query("UPDATE matches SET seed = 'breaks'");
    for (let i = 0; i < 150; i++) await bowl(pool, 'demo', 99);
    const said = (await ballsSince(pool, 'demo', 0)).filter((b) => b.extraType === null && !b.wicket);
    const repeats = said.filter((b, i) => said.slice(Math.max(0, i - 10), i).some((x) => shape(x) === shape(b)));
    expect(repeats.map((b) => b.commentary)).toEqual([]);
  });
  it('sends the match situation with every ball that has one, worked out from the balls', async () => {
    for (let i = 0; i < 60; i++) await bowl(pool, 'demo', 99);
    const balls = await ballsSince(pool, 'demo', 0);
    expect(balls.filter((b) => b.situation).length).toBeGreaterThan(15);
    for (const b of balls) expect(b.situation).toBe(situations(balls.filter((x) => x.round === b.round), 2).get(b.seq) ?? null);
  });
  it('never sends the secret seed to a fan', async () => {
    const { rows: [m] } = await pool.query("SELECT seed FROM matches WHERE id = 'demo'");
    expect(JSON.stringify([await getMatch(pool, 'demo'), await bowl(pool, 'demo', 99)])).not.toContain(m.seed);
  });
  // Given a row of facts, the AI wrote like a row of facts. Given a line that sounds right, it finds words that sound right too.
  it('gives the AI what happened and two written lines for each ball, with no digit to copy', async () => {
    const balls = lookAhead(newMatch(TEAMS, 20), 'accounts', 'demo', 200);
    const given = await linesToReword(balls, []);
    const rows = rowsIn(buildPrompt(balls, given, new Map()));
    expect(rows.map((r) => r.n)).toEqual(balls.map((_, i) => rowId(i)));
    balls.forEach((b, i) => {
      expect(rows[i]!.given).toEqual(given[i]);
      if (b.extraType !== 'noball') expect(new Set(given[i]).size).toBe(2);
      for (const line of given[i]!) expect(isGrounded(unmarked(line), b) && isWorthSaying(unmarked(line), b), line).toBe(true);
    });
    expect(buildPrompt(balls, given, new Map()).split('BALLS\n')[1]!.replace(/^\d+\. /gm, '')).not.toMatch(/\d/);
  });
});
