import { useEffect, useReducer, useState } from 'react';
import type { ChatMessage } from '../../src/chat.js';
import type { InningsSummary } from '../../src/commentary.js';
import type { LiveBall } from '../../src/matches.js';
import type { LeaderboardRow } from '../../src/predictions.js';
import { api } from './api.js';
import { addBalls, mergeMessages, retryDelay } from './feed.js';

export type Connection = 'loading' | 'live' | 'reconnecting' | 'failed';
interface MatchInfo { title: string; oversPerInnings: number; firstSeq: number; latestSummary: InningsSummary | null }

type LiveEvent =
  | LiveBall
  | { type: 'leaderboard'; leaderboard: LeaderboardRow[] }
  | { type: 'chat'; message: ChatMessage }
  | { type: 'summary'; summary: InningsSummary };

const SILENCE_MS = 10_000; // a ball comes every 2.5 seconds, so silence means the connection is dead

/** Follows one match. Every number on screen is worked out from the balls this returns. */
export function useMatch(matchId: string) {
  const [balls, add] = useReducer(addBalls, []);
  const [messages, addMessages] = useReducer(mergeMessages, []);
  const [info, setInfo] = useState<MatchInfo | null>(null);
  const [connection, setConnection] = useState<Connection>('loading');
  const [leaderboard, setLeaderboard] = useState<LeaderboardRow[] | null>(null);
  const [summary, setSummary] = useState<InningsSummary | null>(null);
  const [run, setRun] = useState(0); // goes up when the fan presses "Try again"

  useEffect(() => {
    let socket: WebSocket | null = null;
    let lastSeq: number | null = null; // the last ball received, sent as `since` when we return
    let attempt = 0;
    let stopped = false;
    let retry: ReturnType<typeof setTimeout>;
    let silence: ReturnType<typeof setTimeout>;
    let flush: ReturnType<typeof setTimeout> | undefined;
    let waiting: LiveBall[] = [];

    async function connect() {
      clearTimeout(retry);
      try {
        // Asked on every return too: missed balls are replayed, but a missed summary is not.
        const { match } = await api<{ match: MatchInfo }>(`/matches/${matchId}`);
        if (stopped || socket) return; // closed, or coming back online already connected us
        setInfo(match);
        setSummary(match.latestSummary);
        lastSeq ??= match.firstSeq - 1; // start from the first ball of this match
      } catch {
        return lost();
      }
      const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
      const ws = new WebSocket(`${scheme}://${location.host}/ws?matchId=${matchId}&since=${lastSeq}`);
      socket = ws;
      const heard = () => {
        clearTimeout(silence);
        silence = setTimeout(drop, SILENCE_MS);
      };
      heard();
      ws.onmessage = (message) => {
        heard();
        const event = JSON.parse(message.data) as LiveEvent;
        if (event.type === 'leaderboard') setLeaderboard(event.leaderboard);
        if (event.type === 'chat') addMessages([event.message]);
        if (event.type === 'summary') setSummary(event.summary);
        if (event.type !== 'ball') return;
        lastSeq = event.seq;
        attempt = 0;
        // A replay can bring hundreds of balls at once. Draw them together, not one by one.
        waiting.push(event);
        flush ??= setTimeout(() => {
          add(waiting);
          waiting = [];
          flush = undefined;
          setConnection('live');
        }, 30);
      };
      ws.onclose = () => { if (ws === socket) lost(); };
    }

    // On a dead network the browser can take many seconds to report a close, so do not wait for it.
    function drop() {
      const old = socket;
      if (!old) return;
      lost();
      old.close();
    }

    function lost() {
      socket = null;
      clearTimeout(silence);
      if (stopped) return;
      setConnection(lastSeq === null && attempt >= 2 ? 'failed' : lastSeq === null ? 'loading' : 'reconnecting');
      clearTimeout(retry);
      retry = setTimeout(connect, retryDelay(attempt++));
    }

    const online = () => { if (!socket) void connect(); };
        window.addEventListener('online', online);
    window.addEventListener('offline', drop);
    void connect();

    return () => {
      stopped = true;
      for (const timer of [retry, silence, flush]) clearTimeout(timer);
      window.removeEventListener('online', online);
      window.removeEventListener('offline', drop);
      socket?.close();
    };
  }, [matchId, run]);

  const tryAgain = () => { setConnection('loading'); setRun((n) => n + 1); };
  return { balls, info, summary, leaderboard, messages, addMessages, connection, tryAgain };
}
