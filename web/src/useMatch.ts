import { useEffect, useReducer, useRef, useState } from 'react';
import type { ChatMessage } from '../../src/chat.js';
import type { InningsSummary } from '../../src/commentary.js';
import type { LiveBall } from '../../src/matches.js';
import type { LeaderboardRow, MatchBoard } from '../../src/predictions.js';
import { api } from './api.js';
import { addBalls, caughtUp, mergeMessages, retryDelay, type Away } from './feed.js';
import { recall, remember } from './storage.js';

/** 'polling': the live connection is blocked, so plain web requests fetch the balls. */
export type Connection = 'loading' | 'live' | 'polling' | 'reconnecting' | 'failed';
interface MatchInfo { title: string; oversPerInnings: number; firstSeq: number; lastSeq: number; latestSummary: InningsSummary | null; lastResult: string | null }

type LiveEvent =
  | LiveBall
  | ({ type: 'leaderboard' } & Boards)
  | { type: 'chats'; messages: ChatMessage[] }
  | { type: 'chat-removed'; id: string }
  | { type: 'crowd'; spreadMs: number }
  | { type: 'summary'; summary: InningsSummary };

interface SavedMatch { balls: LiveBall[]; info: MatchInfo; summary: InningsSummary | null }
const savedKey = (matchId: string) => `match-v1:${matchId}`; // raise the number when the shape of a ball changes

/** A disconnection made on purpose: the last ball seen before it, and the last one missed once we are back. */
export interface Drill { from: number; to?: number; result?: NonNullable<ReturnType<typeof caughtUp>> }

const DRILL_MS = 11_000; // long enough to miss about four balls
const MIN_MISSED = 4; // a shorter gap is not worth a card
const SILENCE_MS = 10_000; // a ball comes every 2.7 seconds, so silence means the connection is dead
const POLL_MS = 2500;

/** The leaderboard of every match so far, and of the one being played. */
export interface Boards { leaderboard: LeaderboardRow[]; thisMatch: MatchBoard }

export async function fetchBoards(matchId: string): Promise<Boards> {
  const [all, thisMatch] = await Promise.all([
    api<{ leaderboard: LeaderboardRow[] }>(`/matches/${matchId}/leaderboard`),
    api<MatchBoard>(`/matches/${matchId}/leaderboard?match=current`),
  ]);
  return { ...all, thisMatch };
}

/** Follows one match. Every number on screen is worked out from the balls this returns. */
export function useMatch(matchId: string) {
  const [balls, add] = useReducer(addBalls, []);
  const [messages, addMessages] = useReducer(mergeMessages, []);
  const [info, setInfo] = useState<MatchInfo | null>(null);
  const [connection, setConnection] = useState<Connection>('loading');
  const [leaderboard, setLeaderboard] = useState<Boards | null>(null);
  const [summary, setSummary] = useState<InningsSummary | null>(null);
  const [lastResult, setLastResult] = useState<string | null>(null); // of the newest match that has finished
  // What this phone saw last time. Shown only when the first connection fails.
  const [saved] = useState(() => JSON.parse(recall(savedKey(matchId)) ?? 'null') as SavedMatch | null);
  const [away, setAway] = useState<Away | null>(null);
  const [run, setRun] = useState(0); // goes up when the fan presses "Try again"
  const [drill, setDrill] = useState<Drill | null>(null);
  const startDrill = useRef(() => {});

  useEffect(() => {
    let socket: WebSocket | null = null;
    let lastSeq: number | null = null; // the last ball received, sent as `since` when we return
    let attempt = 0;
    let received = false; // at least one ball is on screen
    let spreadMs = 0; // the server asks for this in a large room, so everyone does not return at once
    let stopped = false;
    let retry: ReturnType<typeof setTimeout>;
    let silence: ReturnType<typeof setTimeout>;
    let flush: ReturnType<typeof setTimeout> | undefined;
    let waiting: LiveBall[] = [];
    let held = false; // cut off on purpose, and only the timer of the test brings us back
    let testingFrom: number | null = null;
    let spoke = false; // the current socket has sent something
    let polling = false;
    let polls = 0;
    let nextPoll: ReturnType<typeof setTimeout>;

    startDrill.current = () => {
      if (!socket || lastSeq === null) return;
      testingFrom = lastSeq;
      held = true;
      setDrill({ from: lastSeq });
      drop();
    };

    async function connect() {
      clearTimeout(retry);
      held = false;
      let newest = 0; // the last ball bowled when we asked
      try {
        // Asked on every return too: missed balls are replayed, but a missed summary is not.
        const { match } = await api<{ match: MatchInfo }>(`/matches/${matchId}`);
        if (stopped || socket) return; // closed, or coming back online already connected us
        setInfo(match);
        setSummary(match.latestSummary);
        setLastResult(match.lastResult);
        newest = match.lastSeq;
        if (testingFrom !== null) {
          setDrill({ from: testingFrom, to: match.lastSeq });
          testingFrom = null;
          // Before the first ball arrived there was nothing to miss
        } else if (lastSeq !== null && received && match.lastSeq - lastSeq >= MIN_MISSED) setAway({ from: lastSeq, to: match.lastSeq });
        lastSeq ??= match.firstSeq - 1; // start from the first ball of this match
      } catch {
        if (!socket) lost(false); // coming back online may have connected us meanwhile
        return;
      }
      const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
      const ws = new WebSocket(`${scheme}://${location.host}/ws?matchId=${matchId}&since=${lastSeq}`);
      socket = ws;
      spoke = false;
      const heard = () => {
        clearTimeout(silence);
        silence = setTimeout(drop, SILENCE_MS);
      };
      heard();
      ws.onmessage = (message) => {
        heard();
        spoke = true;
        stopPolling();
        const event = JSON.parse(message.data) as LiveEvent;
        if (event.type === 'leaderboard') setLeaderboard(event);
        if (event.type === 'chats') addMessages(event.messages);
        if (event.type === 'crowd') spreadMs = event.spreadMs;
        if (event.type === 'chat-removed') addMessages({ removed: event.id });
        if (event.type === 'summary') setSummary(event.summary);
        if (event.type !== 'ball') return;
        lastSeq = event.seq;
        received = true;
        attempt = 0;
        if (event.result) setLastResult(event.result); // noted here, as the next match clears these balls
        // A replay can bring hundreds of balls, in pieces on a slow network. Draw them once, when we
        // have caught up, so that old scores do not flash past or get read out.
        waiting.push(event);
        if (event.seq < newest) return;
        flush ??= setTimeout(() => {
          add(waiting);
          waiting = [];
          flush = undefined;
          setConnection('live');
        }, 30);
      };
      ws.onclose = () => { if (ws === socket) lost(!spoke); };
    }

    // For networks that block WebSockets. The same balls, a little later, and the socket is still tried.
    async function poll() {
      try {
        const { balls } = await api<{ balls: LiveBall[] }>(`/matches/${matchId}/balls?since=${lastSeq}`);
        if (stopped || !polling) return;
        if (balls.length) {
          lastSeq = balls.at(-1)!.seq;
          received = true;
          const finished = balls.findLast((b) => b.result);
          if (finished) setLastResult(finished.result);
          add(balls);
        }
        setConnection('polling');
        // The chat and the leaderboard change less, so they are fetched every fourth time.
        if (polls++ % 4 === 0) {
          const [chat, boards] = await Promise.all([
            api<{ messages: ChatMessage[] }>(`/matches/${matchId}/chat`),
            fetchBoards(matchId),
          ]);
          if (stopped || !polling) return;
          addMessages({ latest: chat.messages });
          setLeaderboard(boards);
        }
      } catch {
        if (stopped || !polling) return;
        setConnection('reconnecting');
      }
      nextPoll = setTimeout(poll, POLL_MS);
    }

    function stopPolling() {
      polling = false;
      clearTimeout(nextPoll);
    }

    // On a dead network the browser can take many seconds to report a close, so do not wait for it.
    function drop() {
      const old = socket;
      if (!old) return;
      lost(!spoke && !held); // a test that cuts the screen off must stay cut off
      old.close();
    }

    function lost(blocked: boolean) {
      socket = null;
      clearTimeout(silence);
      if (stopped) return;
      if (!polling) setConnection(lastSeq !== null ? 'reconnecting' : attempt >= 2 || saved ? 'failed' : 'loading');
      // A socket that closed without a word may be one this network never lets through.
      if (blocked && !polling) {
        polling = true;
        void poll();
      }
      clearTimeout(retry);
      // The test never looks at the clock: it can be set back a moment, and the page once stayed cut off for good.
      retry = setTimeout(connect, held ? DRILL_MS : retryDelay(attempt++, Math.random(), spreadMs));
    }

    const online = () => { if (!socket && !held) void connect(); };
    window.addEventListener('online', online);
    window.addEventListener('offline', drop);
    void connect();

    return () => {
      stopped = true;
      for (const timer of [retry, silence, flush, nextPoll]) clearTimeout(timer);
      window.removeEventListener('online', online);
      window.removeEventListener('offline', drop);
      socket?.close();
    };
  }, [matchId, run]);

  useEffect(() => {
    if (balls.length > 0) remember(savedKey(matchId), JSON.stringify({ balls, info, summary }));
  }, [matchId, balls, info, summary]);

  // Worked out once, as soon as the balls are here. A later match starts a new list, without them.
  useEffect(() => {
    if (drill?.to === undefined || drill.result) return;
    const result = caughtUp(balls, { from: drill.from, to: drill.to });
    if (result) setDrill({ ...drill, result });
  }, [balls, drill]);

  const tryAgain = () => { setConnection('loading'); setRun((n) => n + 1); };
  const shown = balls.length === 0 && connection === 'failed' && saved ? saved : { balls, info, summary };
  const testReconnect = () => startDrill.current();
  return { ...shown, lastResult, away, dismissAway: () => setAway(null), drill, testReconnect, leaderboard, messages, addMessages, connection, tryAgain };
}
