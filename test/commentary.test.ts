import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildPrompt, createPlanner, isGrounded, isGroundedSummary, lookAhead, summarise, templateLine,
} from '../src/commentary.js';
import { ballsSince, bowl, getMatch, seedDemoMatch } from '../src/matches.js';
import { applyBall, newMatch, type Delivery } from '../src/scoring.js';
import { nextDelivery } from '../src/simulator.js';
import { TEAMS } from '../src/teams.js';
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
  it.each(['Sprayed down the leg side.', 'Too wide outside the off side.', 'That one drifts down leg.', 'Wide on the legside.'])(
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
  it('checks every number and name in a summary', () => {
    const facts = 'Mumbai Monsoons finished on 171/4 in 20.0 overs. | Dev Sawant top-scored with 62 off 40 balls';
    expect(isGroundedSummary('Mumbai Monsoons made 171/4. Dev Sawant led the way with 62 off 40.', facts)).toBe(true);
    expect(isGroundedSummary('Mumbai Monsoons made 175. Dev Sawant led the way with 62.', facts)).toBe(false);
    expect(isGroundedSummary('Mumbai Monsoons made 171/4, thanks to Kabir Merchant.', facts)).toBe(false);
  });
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
  // Answers every row it is given with a line that is always true, and a summary with no numbers.
  const helpful = () => fakeLlm((_job, prompt) => {
    const [ballPart, inningsPart] = prompt.split('BALLS\n')[1]!.split('FINISHED INNINGS') as [string, string];
    const ns = (part: string) => [...part.matchAll(/^(\d+)\. /gm)].map((m) => Number(m[1]));
    return {
      lines: ns(ballPart).map((n) => ({ n, text: 'Here is another moment in this match.' })),
      summaries: ns(inningsPart).map((n) => ({ n, text: 'A lively innings comes to an end here.' })),
    };
  });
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
    const { llm, calls } = helpful();
    await createPlanner(pool, llm, 'demo')();
    expect(calls).toHaveLength(1);
    for (let i = 0; i < 60; i++) await bowl(pool, 'demo', 99);
    const balls = await ballsSince(pool, 'demo', 0);
    expect(balls.every((b) => b.commentarySource === 'ai')).toBe(true);
    const { rows } = await pool.query('SELECT summary FROM innings_summaries');
    expect(rows.length).toBeGreaterThan(1);
    expect(rows.every((r) => r.summary.source === 'ai' && r.summary.highlights.length === 3)).toBe(true);
    expect((await getMatch(pool, 'demo'))!.latestSummary).toMatchObject({ source: 'ai' });
  });
  it('uses the template when an admin changes the future, then plans again', async () => {
    await createPlanner(pool, helpful().llm, 'demo')();
    const forced = await bowl(pool, 'demo', 99, 'six');
    // Unless the plan happened to have a six there too, the old line no longer fits.
    if (forced!.commentarySource === 'template') expect(forced!.commentary).toBe(templateLine(forced!));
    await bowl(pool, 'demo', 99, 'wicket');
    await createPlanner(pool, helpful().llm, 'demo')();
    expect((await bowl(pool, 'demo', 99))!.commentarySource).toBe('ai');
  });
  it('falls back to templates when the AI fails or invents things', async () => {
    const down = createPlanner(pool, fakeLlm(() => { throw new Error('429'); }).llm, 'demo');
    await down();
    await down(); // backs off quietly
    expect(await bowl(pool, 'demo', 99)).toMatchObject({ commentarySource: 'template', commentary: expect.stringContaining(' to ') });
    const liar = fakeLlm(() => ({ lines: Array.from({ length: 200 }, (_, n) => ({ n, text: 'He reaches 100!' })), summaries: [] }));
    await createPlanner(pool, liar.llm, 'demo')();
    expect((await bowl(pool, 'demo', 99))!.commentarySource).toBe('template');
  });
  it('never sends the secret seed to a fan', async () => {
    const { rows: [m] } = await pool.query("SELECT seed FROM matches WHERE id = 'demo'");
    expect(JSON.stringify([await getMatch(pool, 'demo'), await bowl(pool, 'demo', 99)])).not.toContain(m.seed);
  });
  it('spells out runs in the prompt, so the AI does not copy a digit', () => {
    const row = `${TEAMS[1].players[6]} to ${striker}: `;
    expect(buildPrompt([ball('four'), ball('single'), ball('two')], new Map()))
      .toContain(`0. ${row}FOUR\n1. ${row}one run\n2. ${row}two runs`);
  });
});
