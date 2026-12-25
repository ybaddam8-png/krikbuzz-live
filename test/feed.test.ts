import { describe, expect, it } from 'vitest';
import { lookAhead } from '../src/commentary.js';
import type { LiveBall } from '../src/matches.js';
import { nextOver } from '../src/predictions.js';
import { applyBall, buildScorecard, newMatch } from '../src/scoring.js';
import { nextDelivery, rngFor } from '../src/simulator.js';
import { TEAMS } from '../src/teams.js';
import { howOut, isShown, onStrike } from '../web/src/ballText.js';
import { addBalls, asOf, atOverEnd, awayNews, caughtUp, lastMatchLine, mergeMessages, openOver, overSoFar, retryDelay, standNow, tabTitle } from '../web/src/feed.js';

const balls = lookAhead(newMatch(TEAMS, 1), 'feed', 'demo', 60)
  .map((b): LiveBall => ({ ...b, at: 0, commentary: '', commentarySource: 'template', situation: null }));

it('ignores repeated balls after a reconnect', () => {
  const first = addBalls([], balls.slice(0, 4));
  expect(addBalls(first, balls.slice(2, 6)).map((b) => b.seq)).toEqual([1, 2, 3, 4, 5, 6]);
});
it('starts again with each new match', () => {
  const feed = addBalls([], balls);
  const round = balls.at(-1)!.round;
  expect(round).toBeGreaterThan(1);
  expect(feed.every((b) => b.round === round)).toBe(true);
});
it('waits longer after each failure, up to 15 seconds', () => {
  expect([0, 1, 2, 10].map((n) => retryDelay(n, 1))).toEqual([1000, 2000, 4000, 15_000]);
  expect(retryDelay(0, 0)).toBe(500);
  expect(retryDelay(0, 1, 20_000)).toBe(21_000); // a large room is spread over longer
  expect(retryDelay(0, 0.5, 20_000)).toBe(10_750);
});
it('opens the same over for guesses as the server does, on every ball', () => {
  let state = newMatch(TEAMS, 3);
  for (let i = 0; i < 300; i++) {
    const { event, next } = applyBall(state, 'demo', nextDelivery(state, rngFor('open', state.lastSeq + 1)));
    const server = nextOver(next);
    expect(openOver(event as LiveBall, 3)).toEqual(server && { round: next.round, ...server });
    state = next;
  }
});
it('shows a chat message once, in order, whether it was loaded or arrived live', () => {
  const m = (id: string, at: number) => ({ id, userId: '1', name: 'Asha', text: id, at });
  const live = mergeMessages([], [m('9', 90)]);
  expect(mergeMessages(live, [m('8', 80), m('9', 90), m('10', 100)]).map((x) => x.id)).toEqual(['8', '9', '10']);
  expect(mergeMessages([], Array.from({ length: 130 }, (_, i) => m(String(i), i)))).toHaveLength(100);
});
// Seen live: the winner was on the screen twice, once from the line and once from the summary card.
it('names the last winner only when the summary card does not', () => {
  const now = { round: 3 }, won = 'Hyderabad Hawks won by 4 wickets';
  expect(lastMatchLine(won, { ...now, result: null }, null)).toBe(won);
  expect(lastMatchLine(won, { ...now, result: null }, { round: 2, innings: 2 })).toBeNull();
  expect(lastMatchLine(won, { ...now, result: null }, { round: 3, innings: 1 })).toBe(won); // the card has moved on
  expect(lastMatchLine(won, { ...now, result: won }, null)).toBeNull(); // the match on screen has just ended
  expect(lastMatchLine(null, { ...now, result: null }, null)).toBeNull();
});
it('lets a fresh copy of the chat take away a message that was removed', () => {
  const m = (id: string, at: number) => ({ id, userId: '1', name: 'Asha', text: id, at });
  const shown = mergeMessages([], [m('1', 10), m('2', 20)]);
  expect(mergeMessages(shown, { latest: [m('2', 20), m('3', 30)] }).map((x) => x.id)).toEqual(['2', '3']);
});
it('sums up what a returning fan missed', () => {
  const news = awayNews(balls.slice(0, 10).map((b) => ({ ...b, round: 1 })), { from: 2, to: 6 })!;
  const missed = balls.slice(2, 6);
  expect(news.balls).toBe(4);
  expect(news.newMatch).toBe(false);
  expect(news.innings.reduce((n, i) => n + i.runs, 0)).toBe(missed.reduce((n, b) => n + b.totalRuns, 0));
  expect(news.innings.flatMap((i) => i.out)).toEqual(missed.flatMap((b) => b.wicket?.batter ?? []));
  expect(awayNews(balls.slice(0, 5), { from: 2, to: 6 })).toBeNull(); // still arriving
  expect(awayNews(balls.slice(7, 10), { from: 2, to: 9 })!.newMatch).toBe(true);
});
it('says whether a reconnect brought back every ball once', () => {
  const list = balls.slice(0, 10).map((b) => ({ ...b, round: 1 }));
  expect(caughtUp(list, { from: 2, to: 6 })).toMatchObject({ whole: true, got: list.slice(2, 6) });
  expect(caughtUp(list.slice(0, 5), { from: 2, to: 6 })).toBeNull(); // still arriving
  expect(caughtUp(list.filter((b) => b.seq !== 4), { from: 2, to: 6 })!.whole).toBe(false);
  expect(caughtUp([...list.slice(0, 4), ...list.slice(3)], { from: 2, to: 6 })!.whole).toBe(false);
  expect(caughtUp(list.slice(4), { from: 2, to: 6 })!.whole).toBe(true); // a new match began while away
  // A new match began just as we rejoined, so none of the missed balls is on screen. Nothing was lost.
  expect(caughtUp(list.slice(7), { from: 2, to: 6 })).toEqual({ got: [], whole: true });
});

it('marks the batter who faces the next ball, and nobody when a new one is coming in', () => {
  let state = newMatch(TEAMS, 20);
  for (let i = 0; i < 2000; i++) {
    const { event, next } = applyBall(state, 'demo', nextDelivery(state, rngFor('strike', state.lastSeq + 1)));
    const facing = next.teams[next.innings - 1]!.players[next.striker]!;
    const isKnown = !event.inningsComplete && [event.striker, event.nonStriker].includes(facing);
    expect(onStrike(event)).toBe(isKnown ? facing : null);
    state = next;
  }
});

it('filters the feed to wickets, or to fours and sixes off the bat', () => {
  let state = newMatch(TEAMS, 20);
  const seen = { Wickets: 0, Boundaries: 0 };
  for (const outcome of ['six', 'four', 'wicket', 'dot', 'single'] as const) {
    const { event, next } = applyBall(state, 'demo', nextDelivery(state, rngFor('filter', state.lastSeq + 1), outcome));
    expect(isShown(event, 'All')).toBe(true);
    for (const f of ['Wickets', 'Boundaries'] as const) if (isShown(event, f)) seen[f]++;
    state = next;
  }
  expect(seen).toEqual({ Wickets: 1, Boundaries: 2 });
});

it('says how the over being bowled stands against a guess', () => {
  const guess = { round: 1, innings: 1, over: 0 };
  const over = balls.filter((b) => b.round === 1 && b.innings === 1 && b.over === 0);
  let runs = 0;
  over.slice(0, -1).forEach((b, i) => {
    runs += b.totalRuns;
    for (const [bucket, low, high] of [['0-5', 0, 5], ['6-10', 6, 10], ['11+', 11, Infinity]] as const) {
      const words = runs > high ? 'past your range' : runs < low ? `${low - runs} short of your range` : 'in your range';
      expect(overSoFar(over.slice(0, i + 1), { ...guess, bucket })).toBe(`${runs} so far, ${words}`);
    }
  });
  expect(overSoFar(over, { ...guess, over: 5, bucket: '0-5' })).toBeNull(); // not started
});

it('takes a removed message off the list', () => {
  const message = (id: string) => ({ id, userId: '1', name: 'A', text: 'hi', at: Number(id) });
  expect(mergeMessages([message('1'), message('2')], { removed: '1' })).toEqual([message('2')]);
});

it('writes dismissals the way a scorecard does', () => {
  expect(howOut({ out: 'caught', bowler: 'B', fielder: 'F' })).toBe('c F b B');
  expect(howOut({ out: 'runout', bowler: null, fielder: 'F' })).toBe('run out (F)');
  expect(howOut({ out: null, bowler: null, fielder: null })).toBe('not out');
});

it('rewinds to an earlier ball, and is live again once that match is gone', () => {
  const feed = addBalls([], balls.slice(0, 8));
  expect(asOf(feed, null)).toBe(feed);
  expect(asOf(feed, 3).map((b) => b.seq)).toEqual([1, 2, 3]);
  const next = addBalls([], balls.slice(8, 12)); // the list starts again with a new match
  expect(asOf(next, 3)).toBe(next);
});

describe('what the match screen says about pairs and overs', () => {
  const long = lookAhead(newMatch(TEAMS, 20), 'feed', 'demo', 100)
    .map((b): LiveBall => ({ ...b, at: 0, commentary: '', commentarySource: 'template', situation: null }));
  const innings = long.filter((b) => b.innings === 1);
  const fell = innings.findLastIndex((b) => b.wicket);

  it('gives the current partnership and the last batter out', () => {
    for (let upto = 1; upto <= innings.length; upto++) {
      const so = innings.slice(0, upto);
      const card = buildScorecard(so);
      const out = so.findLast((b) => b.wicket);
      const stand = so.slice(so.findLastIndex((b) => b.wicket) + 1);
      expect(standNow(so)).toEqual({
        runs: stand.reduce((n, b) => n + b.totalRuns, 0),
        balls: stand.filter((b) => b.extraType !== 'wide').length,
        lastOut: out ? card.batting.find((b) => b.name === out.wicket!.batter) : null,
      });
    }
    expect(fell).toBeGreaterThanOrEqual(0); // the check above has to have seen a wicket
  });

  it('gives the batters and the bowler as they stood when an over ended', () => {
    const end = innings.filter((b) => b.overComplete)[1]!;
    const card = buildScorecard(innings.filter((b) => b.seq <= end.seq));
    const notes = atOverEnd(long, end);
    expect(notes.batters.map((b) => b.name).sort()).toEqual(
      card.batting.filter((b) => !b.out && [end.striker, end.nonStriker].includes(b.name)).map((b) => b.name).sort());
    expect(notes.bowler).toEqual(card.bowling.find((b) => b.name === end.bowler));
    expect(notes.runs).toBe(innings.filter((b) => b.over === end.over).reduce((n, b) => n + b.totalRuns, 0));
  });
});

it('puts the live score in the tab title, and only while it is live', () => {
  const b = balls[3]!;
  const score = `${b.score.runs}/${b.score.wickets} (${b.score.overs}) MUM · Krikbuzz Live`;
  expect(tabTitle(b, true)).toBe(score);
  expect(tabTitle(b, false)).toBe('Krikbuzz Live'); // offline or reconnecting: an old score would mislead
  expect(tabTitle(undefined, true)).toBe('Krikbuzz Live');
});
