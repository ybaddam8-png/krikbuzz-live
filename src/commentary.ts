import type pg from 'pg';
import { z } from 'zod';
import type { Llm } from './llm.js';
import { FAR, nextBall, OFF_SIDE, PLACES, type Play } from './play.js';
import { buildScorecard, type BallEvent, type MatchState } from './scoring.js';
import { TEAMS } from './teams.js';

const PLAN_AHEAD = 200; // balls per AI call: 28,800 balls or more a day in fewer than 200 calls
const REFILL_BELOW = 60; // ask for more when any of the next 60 balls has no line yet
const REFUSED_RUN = 10; // this many balls in a row with no true line means the reply went wrong, not the lines

// ---------- One ball ----------

const DISMISSAL = {
  bowled: 'bowled', lbw: 'lbw', caught: 'caught by', stumped: 'stumped by', runout: 'run out by',
} as const;

/** What happened, in words. The AI sees exactly this, and the fallback line is built from it. */
export function describeBall(b: BallEvent): string {
  if (b.wicket) return `OUT, ${DISMISSAL[b.wicket.kind]}${b.wicket.fielder ? ` ${b.wicket.fielder}` : ''}`;
  const runs = b.batRuns === 6 ? 'SIX' : b.batRuns === 4 ? 'FOUR' : b.batRuns === 0 ? 'no run' : `${b.batRuns} run${b.batRuns > 1 ? 's' : ''}`;
  if (b.extraType === 'wide') return 'wide';
  if (b.extraType === 'noball') return b.batRuns ? `no-ball, and ${runs} off the bat` : 'no-ball';
  if (b.extraType) return b.extraType === 'bye' ? '1 bye' : '1 leg-bye';
  return runs;
}

const BALL = { yorker: 'a yorker', full: 'a full ball', 'good length': 'a good length ball', short: 'a short ball' } as const;
const SHOT = {
  drive: 'driven', pull: 'pulled', cut: 'cut', flick: 'flicked', sweep: 'swept', defend: 'defended', leave: 'left alone',
} as const;

/** What the bat did, such as "driven past long on". Null when the bat played no part. */
function describeShot(b: BallEvent): string | null {
  if (!b.play?.shot) return null;
  const { shot, place } = b.play;
  const towards = b.batRuns === 6 ? 'over' : b.batRuns === 4 ? 'past' : 'to';
  return place ? `${SHOT[shot]} ${towards} ${place}` : SHOT[shot];
}
const stoppedBy = (b: BallEvent) => (b.wicket ? null : b.play?.fielder ?? null);

/** How it was bowled and hit, for the AI. Empty for a wide, and for balls stored before plays were. */
export function describePlay(b: BallEvent): string {
  if (!b.play?.length) return '';
  const fielder = stoppedBy(b);
  return [BALL[b.play.length], describeShot(b), fielder && `fielded by ${fielder}`].filter(Boolean).join(', ');
}

/** The same facts in one of a few wordings, for a ball with no AI line. */
function playInWords(b: BallEvent): string {
  if (!b.play?.length) return '';
  const ball = BALL[b.play.length];
  const shot = describeShot(b);
  const fielder = stoppedBy(b);
  const wordings = !shot ? [`, ${ball}`, `. It was ${ball}`]
    : fielder ? [`, ${shot}, where ${fielder} fields`, `, ${ball} ${shot}`, `. It was ${ball}, ${shot}, and ${fielder} stops it`]
    : [`, ${ball} ${shot}`, `. It was ${ball}, ${shot}`];
  return wordings[b.seq % wordings.length]!;
}

export const templateLine = (b: BallEvent) =>
  `${b.bowler} to ${b.striker}: ${describeBall(b)}${b.freeHit ? ' (free hit)' : ''}${playInWords(b)}.`;

/** Two balls with the same facts deserve the same line. Anything else must not share one. */
export const ballFacts = (b: BallEvent) =>
  [b.bowler, b.striker, describeBall(b), describePlay(b), b.freeHit, b.score.runs, b.score.wickets, b.score.overs].join('|');

const KEEPERS = TEAMS.map((t) => t.players[0]!);
const NAME_PARTS = new Set(TEAMS.flatMap((t) => t.players).flatMap((p) => p.toLowerCase().split(' ')));

const mentionsOthers = (line: string, allowed: string) => {
  const ok = new Set(allowed.toLowerCase().split(/[^\p{L}]+/u));
  return line.toLowerCase().split(/[^\p{L}]+/u).some((word) => NAME_PARTS.has(word) && !ok.has(word));
};

const BATS = /^(faces|facing|takes (a|one|two|three)|(runs?|scampers|jogs)\b(?! (in|up)\b)|drives|pulls|cuts|flicks|sweeps|defends|blocks|hits|smashes|launches|nudges|pushes|taps)\b/i;

/** True if the bowler or a fielder is said to bat. Seen live: "<bowler> and <batter> complete a single". */
function otherBats(line: string, b: BallEvent): boolean {
  return [b.bowler, b.play?.fielder, b.wicket?.fielder].filter((name) => name != null).some((name) => {
    const surname = name.split(' ').at(-1)!;
    const at = line.indexOf(surname);
    return at >= 0 && (BATS.test(line.slice(at + surname.length).trim()) || /\b(combine|complete)\b/i.test(line));
  });
}

const PLACE_NAMES = new RegExp(`\\b(${PLACES.toSorted((a, b) => b.length - a.length).join('|')})\\b`, 'g');

/** Every place named must be where the ball went. "Cover" is also true of deep cover, but not the reverse. */
function placesAreTrue(line: string, b: BallEvent): boolean {
  const said = line.toLowerCase().replace(/\bmid[ -]?(wicket|on|off)\b/g, 'mid-$1').replace(/\blong-(on|off)\b/g, 'long $1')
    .replace(/\bcovers\b/g, 'cover').match(PLACE_NAMES) ?? [];
  return said.every((place) => b.play?.place?.endsWith(place));
}

// Words the AI adds only to make a line longer, such as "defends to mid-off area here".
const PADDED = /\b(now|today|here|area|region)[.!]?$|\b(batter|batsman|bowler|fielder) (?=[A-Z])/;

const lengthIs = (length: Play['length']) => (b: BallEvent) => b.play?.length === length;
const shotIs = (shot: Play['shot']) => (b: BallEvent) => b.play?.shot === shot;
const placeIs = (test: (place: string) => boolean) => (b: BallEvent) => !!b.play?.place && test(b.play.place);
/** Runs the batters ran. An odd number swaps them. */
const runsRun = (b: BallEvent) => b.batRuns + (b.extraType === 'bye' || b.extraType === 'legbye' ? b.extraRuns : 0);

// Words that claim a fact, and when that claim is true.
const CLAIMS: [RegExp, (b: BallEvent) => boolean][] = [
  [/\b(four|fours)\b/i, (b) => b.batRuns === 4],
  [/\b(six|sixes|maximum)\b/i, (b) => b.batRuns === 6],
  [/\b(boundary|rope|ropes)\b/i, (b) => b.batRuns >= 4],
  [/\b(two|couple|double|brace)\b/i, (b) => b.batRuns === 2],
  [/\b(three|triple)\b/i, (b) => b.batRuns === 3],
  [/\b(single)\b/i, (b) => b.batRuns === 1],
  [/(?<!\b(den(y|ies|ied|ying)|sav(e|es|ed|ing)|prevent(s|ed|ing)?|stop(s|ped|ping)?|without|not)( \w+){0,3} )\b(a|one) run\b/i, (b) => b.totalRuns === 1],
  [/\bno runs?\b/i, (b) => b.totalRuns === 0],
  [/\bleg[- ]?byes?\b/i, (b) => b.extraType === 'legbye'],
  [/(?<!\bleg[- ])\bbyes?\b/i, (b) => b.extraType === 'bye'],
  [/\b(five|seven|eight|nine|ten|fifty|hundred|century|hat-trick)\b/i, () => false],
  [/\b(out|(?<!mid[ -])wicket|departs|dismissed)\b/i, (b) => b.wicket !== null],
  [/\b(caught|catch|holed out|holes out|hands|snare[sd]?|snaffle[sd]?|pouche[sd]|grab(s|bed)?|holds? on(to)?|held|clings?)\b/i, (b) => b.wicket?.kind === 'caught'],
  [/\b(bowled|castled)\b/i, (b) => b.wicket?.kind === 'bowled'],
  [/\b(lbw|leg before|plumb)\b/i, (b) => b.wicket?.kind === 'lbw'],
  [/\bstumped\b/i, (b) => b.wicket?.kind === 'stumped'],
  [/\brun[- ]?out\b/i, (b) => b.wicket?.kind === 'runout'],
  [/\bwide\b/i, (b) => b.extraType === 'wide'],
  [/\bno-?\s?ball\b/i, (b) => b.extraType === 'noball'],
  [/\bfree hit\b/i, (b) => b.freeHit || b.extraType === 'noball'],
  [/\bdot\b/i, (b) => b.totalRuns === 0 && !b.wicket],
  [/\bstands\b/i, (b) => b.batRuns === 6],
  [/\b(stumps|timber)\b/i, (b) => b.wicket?.kind === 'bowled'],
  // How it was bowled and hit. A ball stored without a play supports none of these.
  [/\byorker\b/i, lengthIs('yorker')],
  [/\bfull\b/i, lengthIs('full')],
  [/\bshort\b/i, lengthIs('short')],
  [/\bgood[- ]length\b/i, lengthIs('good length')],
  [/\b(drives?|drove|driven|driving)\b/i, shotIs('drive')],
  [/\b(pulls?|pulled|pulling)\b/i, shotIs('pull')],
  [/\b(cuts?|cutting)\b/i, shotIs('cut')],
  [/\b(flicks?|flicked|flicking)\b/i, shotIs('flick')],
  [/\b(sweeps?|swept|sweeping)\b/i, shotIs('sweep')],
  [/\b(block(s|ed)?|defen[cds]\w*)\b/i, shotIs('defend')],
  [/\b(leaves?|left alone|leaving|shoulders arms)\b/i, shotIs('leave')],
  [/\bstroke\b/i, (b) => !!b.play?.shot && b.play.shot !== 'leave'],
  [/\b(miss(es|ed)?|beaten|beats)\b/i, (b) => !!b.play?.length && !b.play.shot],
  [/\b(keeper|behind)\b/i, (b) => b.extraType === 'bye' || b.play?.shot === 'leave' || KEEPERS.includes(b.play?.fielder ?? b.wicket?.fielder ?? '')],
  // Where it went. The names of the places are checked by placesAreTrue().
  [/\bthe deep\b/i, placeIs((place) => FAR.has(place))],
  [/\bdown the ground\b/i, placeIs((place) => /^(long|mid)[ -](on|off)$/.test(place))],
  [/\boff[- ]?side\b/i, placeIs((place) => OFF_SIDE.has(place))],
  [/\b(leg|on)[- ]?side\b/i, placeIs((place) => !OFF_SIDE.has(place))],
  [/\bgaps?\b/i, (b) => b.batRuns >= 4],
  // Who is facing next.
  [/\b(keep|retain|hold|farm)(s|ing)?( on to)?( the)? strike\b/i, (b) => !b.wicket && runsRun(b) % 2 === (b.overComplete ? 1 : 0)],
  [/\b(rotat\w+|swap\w*|chang\w+)( the)? (strike|ends)\b/i, (b) => runsRun(b) % 2 === 1],
  [/\boverstep\w*/i, (b) => b.extraType === 'noball'],
  // The data never says any of these.
  [/\b(outside|wide of|down)( the)? (off|leg)\b|\bnew (batter|batsman|man)\b/i, () => false],
  [/\b((?<!good[- ])length|bouncer|full toss|slower ball|googly|swing|seam|spin|(off|leg|middle) stump|stump|edged?|edges|turf|flat)\b/i, () => false],
  [/\b(hooks?|hooked|glances?|glanced|scoops?|scooped|reverse|direct hit|quick feet|footwork)\b/i, () => false],
  [/\b(slips?|extra cover|silly|backward|cow corner|tier|roof|down (the )?leg)\b/i, () => false],
  [/\b(spell|first ball|last ball|maiden|crowd|off the mark|duck|milestone|partnership|in a row|consecutive|back[- ]to[- ]back|drop(s|ped))\b/i, () => false],
];

/** Accept an AI line only if everything it claims is in the ball data. */
export function isGrounded(line: string, b: BallEvent): boolean {
  return line.length >= 5 && line.length <= 160
    && !/\d/.test(line) && !PADDED.test(line)
    && !mentionsOthers(line, `${b.bowler} ${b.striker} ${b.wicket?.fielder ?? ''} ${b.play?.fielder ?? ''}`)
    && !otherBats(line, b) && placesAreTrue(line, b)
    && CLAIMS.every(([word, isTrue]) => !word.test(line) || isTrue(b));
}

// ---------- One innings ----------

export interface Summary { text: string; highlights: string[] }
/** A summary as stored and sent. */
export interface InningsSummary extends Summary { round: number; innings: number; battingTeam: string; source: 'ai' | 'template' }

/** The innings in three highlights, every number worked out from the stored balls. */
export function summarise(balls: BallEvent[]): Summary {
  const last = balls.at(-1)!;
  const card = buildScorecard(balls);
  const bat = card.batting.reduce((a, b) => (b.runs > a.runs ? b : a));
  const bowl = card.bowling.reduce((a, b) => (b.wickets > a.wickets || (b.wickets === a.wickets && b.runs < a.runs) ? b : a));
  const overs = new Map<number, number>();
  for (const b of balls) overs.set(b.over, (overs.get(b.over) ?? 0) + b.totalRuns);
  const [bigOver, bigRuns] = [...overs].reduce((a, b) => (b[1] > a[1] ? b : a));
  return {
    text: `${last.battingTeam} finished on ${last.score.runs}/${last.score.wickets} in ${last.score.overs} overs.${last.result ? ` ${last.result}.` : ''}`,
    highlights: [
      `${bat.name} top-scored with ${bat.runs} off ${bat.balls} balls`,
      `${bowl.name} took ${bowl.wickets} for ${bowl.runs}`,
      `Over ${bigOver + 1} was the biggest, with ${bigRuns} runs`,
    ],
  };
}

const summaryFacts = (s: Summary) => [s.text, ...s.highlights].join(' | ');
const numbersIn = (text: string) => text.match(/\d+(?:\.\d+)?/g) ?? [];

/** Every number and every player in the AI summary must appear in the facts. */
export function isGroundedSummary(text: string, facts: string): boolean {
  const known = new Set(numbersIn(facts));
  return text.length >= 20 && text.length <= 500
    && numbersIn(text).every((n) => known.has(n))
    && !mentionsOthers(text, facts)
    && !/\b(fifty|half-century|century|hundred|hat-trick|maiden)\b/i.test(text);
}

// ---------- Used while bowling: one quick lookup, never an AI call ----------

async function prepared(tx: pg.PoolClient, matchId: string, seq: number, kind: 'ball' | 'summary', facts: string) {
  const { rows: [row] } = await tx.query<{ line: string | null }>(
    'SELECT line FROM commentary WHERE match_id = $1 AND seq = $2 AND kind = $3 AND facts = $4', [matchId, seq, kind, facts]);
  return row?.line ?? null;
}

export async function commentaryFor(tx: pg.PoolClient, b: BallEvent) {
  const line = await prepared(tx, b.matchId, b.seq, 'ball', ballFacts(b));
  return { commentary: line ?? templateLine(b), commentarySource: line ? ('ai' as const) : ('template' as const) };
}

/** Save the summary when an innings ends. Returns the message for the fans. */
export async function summariseInnings(tx: pg.PoolClient, last: BallEvent) {
  const { rows } = await tx.query<{ event: BallEvent }>(
    'SELECT event FROM balls WHERE match_id = $1 AND round = $2 AND innings = $3 ORDER BY seq',
    [last.matchId, last.round, last.innings]);
  const summary = summarise(rows.map((r) => r.event));
  const line = await prepared(tx, last.matchId, last.seq, 'summary', summaryFacts(summary));
  const saved: InningsSummary = {
    round: last.round, innings: last.innings, battingTeam: last.battingTeam,
    text: line ?? summary.text, highlights: summary.highlights, source: line ? 'ai' : 'template',
  };
  await tx.query(
    `INSERT INTO innings_summaries (match_id, round, innings, summary) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
    [last.matchId, last.round, last.innings, saved]);
  return { type: 'summary', matchId: last.matchId, summary: saved };
}

// ---------- The planner: writes lines before the balls are bowled ----------

/** Play the match forward without saving. The simulator is seeded, so these are the real next balls. */
export function lookAhead(state: MatchState, seed: string, matchId: string, count: number): BallEvent[] {
  const balls: BallEvent[] = [];
  for (let s = state; balls.length < count;) {
    const { event, next } = nextBall(s, matchId, seed);
    balls.push(event);
    s = next;
  }
  return balls;
}

/** The same line with the names taken out, so "Rao cuts it" and "Teja cuts it" count as a repeat. */
const wordsOf = (line: string) => line.toLowerCase().split(/[^\p{L}]+/u).filter((word) => word && !NAME_PARTS.has(word));

/** How much two lines sound the same, from 0 (no word in common) to 1. */
function likeness(a: string, b: string): number {
  const [x, y] = [new Set(wordsOf(a)), new Set(wordsOf(b))];
  const both = [...x].filter((word) => y.has(word)).length;
  return both / (x.size + y.size - both || 1);
}

const opensWithName = (line: string) => NAME_PARTS.has(line.toLowerCase().match(/\p{L}+/u)?.[0] ?? '');

/** The line least like any of the recent ones, or null when there is none to choose from. */
export function freshest(lines: string[], recent: string[]): string | null {
  const named = recent.slice(-5).filter(opensWithName).length;
  // One more opening name after several counts as much as a line that sounds the same.
  const repeat = (line: string) => Math.max(0, ...recent.map((r) => likeness(line, r))) + (opensWithName(line) ? named / 5 : 0);
  return lines.toSorted((a, b) => repeat(a) - repeat(b))[0] ?? null;
}

// Two lines for each ball, so there is one to fall back on when the other is untrue or already heard.
export const Reply = z.object({
  lines: z.array(z.object({ n: z.int(), first: z.string(), second: z.string() })),
  summaries: z.array(z.object({ n: z.int(), text: z.string() })),
});

/**
 * The number each row carries in the prompt and in the reply: 100, 647, 294, 841 and so on, never twice in
 * 900 rows. Seen live with 0, 1, 2: the AI skipped a row and counted on, so the next 80 lines each described
 * the ball after their own. Out of order, a number can only be copied from its row, not counted.
 */
export const rowId = (i: number) => 100 + ((i * 547) % 900);

// What a line can be about, in turn, and when the ball has it. The bowler and the result are always there.
const ABOUT: [string, (b: BallEvent) => unknown][] = [
  ['the fielder', stoppedBy], ['the shot', (b) => b.play?.shot], ['the bowler', () => true], ['where it went', (b) => b.play?.place],
  ['the result', () => true], ['the length', (b) => b.play?.length], ['the shot', (b) => b.play?.shot],
];

/**
 * What each line should be about and how long it should be. Code picks, because the AI left alone wrote
 * "<fielder> fields at <place>" for almost every dot ball. The fielder gets one turn in seven.
 */
export function angles(balls: BallEvent[]): { about: string; size: 'short' | 'full' }[] {
  let before = '';
  return balls.map((b) => {
    const turn = b.seq % ABOUT.length;
    const [about] = [...ABOUT.slice(turn), ...ABOUT.slice(1, turn)].find(([name, has]) => name !== before && has(b))!;
    before = about;
    return { about, size: b.seq % 2 ? 'short' : 'full' };
  });
}

export function buildPrompt(balls: BallEvent[], summaries: Map<number, string>): string {
  // Numbers are spelled out, because a line that copies a digit is rejected.
  const inWords = (b: BallEvent) => describeBall(b).replace(/[123]/, (d) => ['one', 'two', 'three'][Number(d) - 1]!);
  const notes = angles(balls).map(({ about, size }) => ` [${about}, ${size}]`);
  const rows = balls.map((b, i) => `${rowId(i)}. ${b.bowler} to ${b.striker}: ${inWords(b)}${b.freeHit ? ' (free hit)' : ''}${b.play?.length ? `; ${describePlay(b)}` : ''}${notes[i]}`);
  const facts = [...summaries].map(([i, text]) => `${rowId(i)}. ${text}`);
  return `You are a lively cricket commentator. Write two different lines for each numbered ball below, and one summary for each finished innings.

Rules for ball lines:
- Each row ends with a note in brackets, such as "[the shot, short]". Both lines for that row are mainly about the thing named there, and never quote the note.
- "short" means 4 to 7 words, quick and punchy. "full" means 8 to 13 words, with how it was hit or stopped, or what it means for the batter or the bowler. Both sound spoken, with some life in them. Not a bare label such as "Defended toward cover." or "Merchant fields." Never end a line with "now", "today", "here" or "area". Never copy the row or its "bowler to batter" form.
- "first" and "second" must be worded differently, starting with a different word. A fan hears one of them.
- No wording may come back within the next thirty balls. Vary the opening, the verb and the order.
- The screen already shows who bowled and who batted, so most lines need no name. Open with a name in at most one line in five, and never write "<name> fields", "<name> gathers" or "<name> collects" twice in ten rows.
- Keep the energy for fours, sixes and wickets.
- Examples of the style, without names: "Tucked up by a yorker, nothing doing." "Full, and driven to mid-off for a quick single." "FOUR! Too short, and that has been pulled away!" "SIX! Swept over the rope, what a hit!" "OUT! The breakthrough arrives, and the batter has to go."
- The row says how the ball was bowled and hit, where it went and who fielded it. Use one or two of those facts, not all of them, and copy place names exactly.
- Add no other fact: no swing, spin, edge, gap, footwork, dropped catch, crowd, spell, record, new batter, or first or last ball. A wide has no side: never say off or leg. If the row gives no shot or no place, name none.
- The first name in a row is the bowler, and the second is the batter. Only the batter bats and runs. Do not say who keeps the strike.
- Do not write any digit, score or over number. Name only players in that row. A surname alone is fine.
- Only a caught batter is caught. On any other ball the fielder stops or fields it, and never holds, grabs or snares it.
- Say "out", "four", "six", "wide" or "no-ball" only if that row says so.

Rules for summaries:
- Two sentences. Use only the numbers and names given. Do not add up or work out new numbers.

The rows are in match order, but their numbers are not. For each row, copy its own number into "n", then write about that row only. Leave no row out.

BALLS
${rows.join('\n')}

FINISHED INNINGS
${facts.join('\n') || 'none (return an empty list)'}`;
}

export function createPlanner(pool: pg.Pool, llm: Llm, matchId: string) {
  let busy = false;
  let notBefore = 0;
  let failures = 0;
  let askedAgain = 0; // balls up to this seq have had their second chance

  async function plan(): Promise<boolean> {
    const { rows: [match] } = await pool.query<{ state: MatchState; seed: string }>(
      'SELECT state, seed FROM matches WHERE id = $1', [matchId]);
    const ahead = lookAhead(match!.state, match!.seed, matchId, PLAN_AHEAD);
    const { rows: planned } = await pool.query<{ seq: string; facts: string; line: string | null }>(
      "SELECT seq, facts, line FROM commentary WHERE match_id = $1 AND seq > $2 AND kind = 'ball' ORDER BY seq", [matchId, match!.state.lastSeq]);
    const factsBySeq = new Map(planned.map((p) => [Number(p.seq), p.facts]));
    // A new version of the simulator can change the future. The old facts no longer match, so those are redone.
    const isMissing = (b: BallEvent) => factsBySeq.get(b.seq) !== ballFacts(b);
    if (!ahead.slice(0, REFILL_BELOW).some(isMissing)) return false;
    const missing = ahead.filter(isMissing);

    // Work out the summary facts of every innings that ends inside this batch.
    const { rows: past } = await pool.query<{ event: BallEvent }>(
      'SELECT event FROM balls WHERE match_id = $1 AND round = $2 AND seq <= $3 ORDER BY seq',
      [matchId, match!.state.round, match!.state.lastSeq]);
    const all = [...past.map((p) => p.event), ...ahead];
    const summaries = new Map<number, string>();
    missing.forEach((b, n) => {
      if (b.inningsComplete) {
        summaries.set(n, summaryFacts(summarise(all.filter((x) => x.round === b.round && x.innings === b.innings))));
      }
    });

    const reply = await llm.json('commentary', buildPrompt(missing, summaries), Reply, 150_000);
    const lines = new Map(reply.lines.map((l) => [l.n, [l.first.trim(), l.second.trim()]]));
    const texts = new Map(reply.summaries.map((l) => [l.n, l.text.trim()]));

    // Of the true lines, keep the one least like the last 30. With none, an empty line is saved: the ball
    // gets the template, and we do not ask again.
    const heard = planned.flatMap((p) => p.line ?? []);
    const rows = missing.map((b, n) => {
      const good = (lines.get(rowId(n)) ?? []).filter((l) => isGrounded(l, b));
      const full = good.filter((l) => l.split(/\s+/).length >= 4); // "Merchant fields." is true, but dull
      const line = freshest(full.length ? full : good, heard.slice(-30));
      if (line) heard.push(line);
      return { seq: b.seq, kind: 'ball', facts: ballFacts(b), line };
    });
    const accepted = rows.filter((r) => r.line).length;
    // A long run without one true line is left unsaved, so the next call asks for those balls once more.
    const again = new Set<number>();
    for (let from = 0, i = 0; i <= rows.length; i++) {
      if (rows[i] && !rows[i]!.line) continue;
      if (i - from >= REFUSED_RUN) rows.slice(from, i).filter((r) => r.seq > askedAgain).forEach((r) => again.add(r.seq));
      from = i + 1;
    }
    for (const [n, facts] of summaries) {
      const text = texts.get(rowId(n));
      rows.push({ seq: missing[n]!.seq, kind: 'summary', facts, line: text && isGroundedSummary(text, facts) ? text : null });
    }
    await pool.query(
      `INSERT INTO commentary (match_id, seq, kind, facts, line)
       SELECT $1, seq, kind, facts, line FROM jsonb_to_recordset($2::jsonb) AS r(seq bigint, kind text, facts text, line text)
       ON CONFLICT (match_id, seq, kind) DO UPDATE SET facts = EXCLUDED.facts, line = EXCLUDED.line`,
      [matchId, JSON.stringify(rows.filter((r) => r.kind === 'summary' || !again.has(r.seq)))]);
    askedAgain = Math.max(askedAgain, ...again);
    await pool.query('DELETE FROM commentary WHERE match_id = $1 AND seq <= $2', [matchId, match!.state.lastSeq]);
    console.log(`commentary: ${accepted} of ${missing.length} balls have an AI line${again.size ? `, asking again for ${again.size}` : ''}`);
    return true;
  }

  /** Call after every ball. It returns at once if there is nothing to do or a call is running. */
  return async function tick() {
    if (busy || Date.now() < notBefore) return;
    busy = true;
    try {
      const called = await plan();
      failures = 0;
      notBefore = Date.now() + (called ? 60_000 : 10_000);
    } catch (err) {
      // Wait longer after each failure: 1, 2, 4 ... up to 30 minutes. Fans see template lines meanwhile.
      const minutes = Math.min(2 ** failures++, 30);
      notBefore = Date.now() + minutes * 60_000;
      console.error(`commentary failed, next try in ${minutes} min:`, (err as Error).message);
    } finally {
      busy = false;
    }
  };
}
