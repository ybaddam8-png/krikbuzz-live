import type pg from 'pg';
import { z } from 'zod';
import type { Llm } from './llm.js';
import { applyBall, buildScorecard, type BallEvent, type MatchState } from './scoring.js';
import { nextDelivery, rngFor } from './simulator.js';
import { TEAMS } from './teams.js';

const PLAN_AHEAD = 200; // balls per AI call: 28,800 balls or more a day in fewer than 200 calls
const REFILL_BELOW = 60; // ask for more when any of the next 60 balls has no line yet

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

export const templateLine = (b: BallEvent) => `${b.bowler} to ${b.striker}: ${describeBall(b)}${b.freeHit ? ' (free hit)' : ''}.`;

/** Two balls with the same facts deserve the same line. Anything else must not share one. */
export const ballFacts = (b: BallEvent) =>
  [b.bowler, b.striker, describeBall(b), b.freeHit, b.score.runs, b.score.wickets, b.score.overs].join('|');

const NAME_PARTS = new Set(TEAMS.flatMap((t) => t.players).flatMap((p) => p.toLowerCase().split(' ')));

const mentionsOthers = (line: string, allowed: string) => {
  const ok = new Set(allowed.toLowerCase().split(/[^\p{L}]+/u));
  return line.toLowerCase().split(/[^\p{L}]+/u).some((word) => NAME_PARTS.has(word) && !ok.has(word));
};

// Words that claim a fact, and when that claim is true.
const CLAIMS: [RegExp, (b: BallEvent) => boolean][] = [
  [/\b(four|fours)\b/i, (b) => b.batRuns === 4],
  [/\b(six|sixes|maximum)\b/i, (b) => b.batRuns === 6],
  [/\b(boundary|rope|ropes)\b/i, (b) => b.batRuns >= 4],
  [/\b(two|couple|double|brace)\b/i, (b) => b.batRuns === 2],
  [/\b(three|triple)\b/i, (b) => b.batRuns === 3],
  [/\b(single)\b/i, (b) => b.batRuns === 1],
  [/\b(five|seven|eight|nine|ten|fifty|hundred|century|hat-trick)\b/i, () => false],
  [/\b(out|wicket|departs|dismissed)\b/i, (b) => b.wicket !== null],
  [/\b(caught|catch|holed out|holes out)\b/i, (b) => b.wicket?.kind === 'caught'],
  [/\b(bowled|castled)\b/i, (b) => b.wicket?.kind === 'bowled'],
  [/\b(lbw|leg before|plumb)\b/i, (b) => b.wicket?.kind === 'lbw'],
  [/\bstumped\b/i, (b) => b.wicket?.kind === 'stumped'],
  [/\brun[- ]?out\b/i, (b) => b.wicket?.kind === 'runout'],
  [/\bwide\b/i, (b) => b.extraType === 'wide'],
  [/\bno-?\s?ball\b/i, (b) => b.extraType === 'noball'],
  [/\bfree hit\b/i, (b) => b.freeHit || b.extraType === 'noball'],
  [/\bdot\b/i, (b) => b.totalRuns === 0 && !b.wicket],
  [/\bstands\b/i, (b) => b.batRuns === 6],
  // The data does not say how a ball was bowled or hit, where it went, or what came before it.
  [/\b(length|yorker|bouncer|full toss|short ball|slower ball|googly|swing|seam|spin|stumps?|edged?|edges)\b/i, () => false],
  [/\b(covers?|mid-?(on|off|wicket)|square leg|fine leg|third man|long[- ](on|off)|gully|slips?|the deep|tier|roof)\b/i, () => false],
  [/\b(leg[- ]?side|off[- ]?side|down (the )?leg)\b/i, () => false],
  [/\b(drives?|driven|pulls?|pulled|sweeps?|swept|flicks?|flicked|hooks?|hooked|glances?|glanced)\b/i, () => false],
  [/\b(spell|first ball|last ball|maiden|crowd)\b/i, () => false],
  [/\b(block(s|ed)?|defen[cds]\w*|miss(es|ed)?|beaten|beats|leaves?|left alone|stroke|turf)\b/i, () => false],
];

/** Accept an AI line only if everything it claims is in the ball data. */
export function isGrounded(line: string, b: BallEvent): boolean {
  return line.length >= 5 && line.length <= 160
    && !/\d/.test(line)
    && !mentionsOthers(line, `${b.bowler} ${b.striker} ${b.wicket?.fielder ?? ''}`)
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
    const { event, next } = applyBall(s, matchId, nextDelivery(s, rngFor(seed, s.lastSeq + 1)));
    balls.push(event);
    s = next;
  }
  return balls;
}

const Reply = z.object({
  lines: z.array(z.object({ n: z.int(), text: z.string() })),
  summaries: z.array(z.object({ n: z.int(), text: z.string() })),
});

export function buildPrompt(balls: BallEvent[], summaries: Map<number, string>): string {
  // Numbers are spelled out, because a line that copies a digit is rejected.
  const inWords = (b: BallEvent) => describeBall(b).replace(/[123]/, (d) => ['one', 'two', 'three'][Number(d) - 1]!);
  const rows = balls.map((b, n) => `${n}. ${b.bowler} to ${b.striker}: ${inWords(b)}${b.freeHit ? ' (free hit)' : ''}`);
  const facts = [...summaries].map(([n, text]) => `${n}. ${text}`);
  return `You are a lively cricket commentator. Write one line for each numbered ball below, and one summary for each finished innings.

Rules for ball lines:
- Write 6 to 14 words that sound spoken. Never copy the row or its "bowler to batter" form.
- Vary the wording from ball to ball, and keep the energy for fours, sixes and wickets.
- Examples of the style, without names: "Nothing doing, the bowler wins that little battle." "They scamper through for a single." "FOUR! That raced away and nobody was stopping it." "SIX! Absolutely launched!" "OUT! The breakthrough arrives, and the batter has to go.
- Use only what the row says. Do not invent the shot, the direction, the length, the pitch, the crowd or any record.
- So never write words like length, yorker, stumps, covers, drive, pull, flick, sweep, spell, or first or last ball.
- For no run, say only that no run came or that the bowler kept it tight. Never say the batter blocked, defended, missed or left it.
- Do not write any digit, score or over number. Name only players in that row. A surname alone is fine.
- Say "out", "four", "six", "wide" or "no-ball" only if that row says so.

Rules for summaries:
- Two sentences. Use only the numbers and names given. Do not add up or work out new numbers.

Return "n" exactly as given.

BALLS
${rows.join('\n')}

FINISHED INNINGS
${facts.join('\n') || 'none (return an empty list)'}`;
}

export function createPlanner(pool: pg.Pool, llm: Llm, matchId: string) {
  let busy = false;
  let notBefore = 0;
  let failures = 0;

  async function plan(): Promise<boolean> {
    const { rows: [match] } = await pool.query<{ state: MatchState; seed: string }>(
      'SELECT state, seed FROM matches WHERE id = $1', [matchId]);
    const ahead = lookAhead(match!.state, match!.seed, matchId, PLAN_AHEAD);
    const { rows: planned } = await pool.query<{ seq: string; facts: string }>(
      "SELECT seq, facts FROM commentary WHERE match_id = $1 AND seq > $2 AND kind = 'ball'", [matchId, match!.state.lastSeq]);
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

    const reply = await llm.json('commentary', buildPrompt(missing, summaries), Reply, 90_000);
    const lines = new Map(reply.lines.map((l) => [l.n, l.text.trim()]));
    const texts = new Map(reply.summaries.map((l) => [l.n, l.text.trim()]));

    // A rejected line is saved as empty: the ball gets the template, and we do not ask again.
    const rows = missing.map((b, n) => {
      const line = lines.get(n);
      return { seq: b.seq, kind: 'ball', facts: ballFacts(b), line: line && isGrounded(line, b) ? line : null };
    });
    for (const [n, facts] of summaries) {
      const text = texts.get(n);
      rows.push({ seq: missing[n]!.seq, kind: 'summary', facts, line: text && isGroundedSummary(text, facts) ? text : null });
    }
    await pool.query(
      `INSERT INTO commentary (match_id, seq, kind, facts, line)
       SELECT $1, seq, kind, facts, line FROM jsonb_to_recordset($2::jsonb) AS r(seq bigint, kind text, facts text, line text)
       ON CONFLICT (match_id, seq, kind) DO UPDATE SET facts = EXCLUDED.facts, line = EXCLUDED.line`,
      [matchId, JSON.stringify(rows)]);
    await pool.query('DELETE FROM commentary WHERE match_id = $1 AND seq <= $2', [matchId, match!.state.lastSeq]);
    const accepted = rows.filter((r) => r.line).length;
    console.log(`commentary: ${accepted} of ${rows.length} AI lines accepted`);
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
