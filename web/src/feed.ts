import type { ChatMessage } from '../../src/chat.js';
import type { LiveBall } from '../../src/matches.js';
import type { Prediction } from '../../src/predictions.js';
import { buildScorecard } from '../../src/scoring.js';
import { TEAMS } from '../../src/teams.js';

/** Add new balls in order. Repeats are ignored, and a new round starts a fresh match. */
export function addBalls(balls: LiveBall[], incoming: LiveBall[]): LiveBall[] {
  for (const ball of incoming) {
    const last = balls.at(-1);
    if (last && ball.seq <= last.seq) continue;
    balls = last && ball.round !== last.round ? [ball] : [...balls, ball];
  }
  return balls;
}

/**
 * The balls as they stood just after ball `at`. All of them when live (`at` is null), and again once
 * the match that ball belonged to is over and a new list has started.
 */
export function asOf(balls: LiveBall[], at: number | null): LiveBall[] {
  const past = at === null ? balls : balls.filter((b) => b.seq <= at);
  return past.length && past.length < balls.length ? past : balls;
}

/** Combine loaded and live messages, oldest first. The same message can arrive both ways. */
export function mergeMessages(list: ChatMessage[], more: ChatMessage[] | { removed: string } | { latest: ChatMessage[] }): ChatMessage[] {
  if ('removed' in more) return list.filter((m) => m.id !== more.removed); // taken down after reports
  if ('latest' in more) return more.latest; // the server's own list, which no longer holds what was taken down
  const byId = new Map([...list, ...more].map((m) => [m.id, m]));
  return [...byId.values()].sort((a, b) => a.at - b.at).slice(-100);
}

/** The last match's winner to show above the feed, or null when the screen already says it. */
export function lastMatchLine(
  lastResult: string | null, last: { round: number; result: string | null },
  card: { round: number; innings: number } | null, // the innings summary being shown
): string | null {
  const cardSaysIt = card?.round === last.round - 1 && card.innings === 2;
  return last.result || cardSaysIt ? null : lastResult;
}

/** The browser tab's name, so a fan can follow the score from another tab. */
export function tabTitle(last: LiveBall | undefined, isLive: boolean): string {
  if (!last || !isLive) return 'Krikbuzz Live'; // an old score would mislead
  const { runs, wickets, overs } = last.score;
  const team = TEAMS.find((t) => t.name === last.battingTeam)!.short;
  return `${runs}/${wickets} (${overs}) ${team} · Krikbuzz Live`;
}

/** The partnership now, and the last batter out in this innings. */
export function standNow(innings: LiveBall[]) {
  const fell = innings.findLastIndex((b) => b.wicket);
  const stand = innings.slice(fell + 1);
  const name = innings[fell]?.wicket!.batter;
  return {
    runs: stand.reduce((n, b) => n + b.totalRuns, 0),
    balls: stand.filter((b) => b.extraType !== 'wide').length, // a no-ball is faced, a wide is not
    lastOut: name ? buildScorecard(innings).batting.find((b) => b.name === name)! : null,
  };
}

/** How an over ended: its runs, the batters still in, and the bowler's figures so far. */
export function atOverEnd(balls: LiveBall[], last: LiveBall) {
  const so = balls.filter((b) => b.innings === last.innings && b.seq <= last.seq);
  const card = buildScorecard(so);
  return {
    runs: so.filter((b) => b.over === last.over).reduce((n, b) => n + b.totalRuns, 0),
    batters: card.batting.filter((b) => !b.out && (b.name === last.striker || b.name === last.nonStriker)),
    bowler: card.bowling.find((b) => b.name === last.bowler)!,
  };
}

/** The balls a reconnect brought back, or null until the last of them is here. `whole`: none missing or repeated. */
export function caughtUp(balls: LiveBall[], { from, to }: Away) {
  if (!balls.length || balls.at(-1)!.seq < to) return null;
  const got = balls.filter((b) => b.seq > from && b.seq <= to);
  const first = Math.max(from + 1, balls[0]!.seq); // the list starts again with each match
  return { got, whole: got.length === Math.max(to - first + 1, 0) && got.every((b, i) => b.seq === first + i) };
}

/** The first and last ball missed. `from` is the last ball seen before the connection was lost. */
export interface Away { from: number; to: number }
export interface AwayNews { balls: number; newMatch: boolean; innings: { team: string; runs: number; out: string[] }[] }

/** What happened while a fan was away, or null until the missed balls have arrived. */
export function awayNews(balls: LiveBall[], { from, to }: Away): AwayNews | null {
  if (!balls.length || balls.at(-1)!.seq < to) return null;
  const missed = balls.filter((b) => b.seq > from && b.seq <= to);
  const innings = [1, 2].map((n) => missed.filter((b) => b.innings === n)).filter((own) => own.length > 0);
  return {
    balls: to - from,
    newMatch: balls[0]!.seq > from + 1, // the list starts again with each match
    innings: innings.map((own) => ({
      team: own[0]!.battingTeam,
      runs: own.reduce((n, b) => n + b.totalRuns, 0),
      out: own.flatMap((b) => b.wicket?.batter ?? []),
    })),
  };
}

/** The over a fan can guess now. In the last over of a match it is the next match's first. The server has the final say. */
export function openOver(last: LiveBall, oversPerInnings: number): { round: number; innings: number; over: number } {
  const { round, innings } = last;
  if (!last.matchComplete) {
    if (!last.inningsComplete && last.over + 1 < oversPerInnings) return { round, innings, over: last.over + 1 };
    if (innings === 1) return { round, innings: 2, over: 0 };
  }
  return { round: round + 1, innings: 1, over: 0 };
}

type Over = Pick<Prediction, 'round' | 'innings' | 'over'>;
/** A range and the over it is for. */
export type Guess = Over & Pick<Prediction, 'bucket'>;
export const sameOver = (a: Over, b: Over) => a.round === b.round && a.innings === b.innings && a.over === b.over;

const RANGES = { '0-5': [0, 5], '6-10': [6, 10], '11+': [11, Infinity] } as const;

/** How the runs of a guessed over stand while it is being bowled, or null before its first ball. */
export function overSoFar(balls: LiveBall[], guess: Guess): string | null {
  const bowled = balls.filter((b) => sameOver(b, guess));
  if (!bowled.length) return null;
  const runs = bowled.reduce((n, b) => n + b.totalRuns, 0);
  const [low, high] = RANGES[guess.bucket];
  return `${runs} so far, ${runs > high ? 'past your range' : runs < low ? `${low - runs} short of your range` : 'in your range'}`;
}

/**
 * 1, 2, 4 ... up to 15 seconds, spread out so a crowd does not reconnect at the same moment.
 * A very large room is told to spread over `spreadMs` more.
 */
export const retryDelay = (attempt: number, random = Math.random(), spreadMs = 0) =>
  Math.min(1000 * 2 ** attempt, 15_000) * (0.5 + random / 2) + random * spreadMs;
