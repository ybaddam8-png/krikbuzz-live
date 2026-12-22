import type { Server } from 'node:http';
import type pg from 'pg';
import { WebSocket, WebSocketServer } from 'ws';
import { ballsSince, listMatches, type LiveBall } from './matches.js';

const HEARTBEAT_MS = 25_000;
const MAX_UNSENT_BYTES = 4_000_000;

interface Fan {
  socket: WebSocket;
  lastSeq: number; // the newest ball this fan has been sent
  waiting: LiveBall[] | null; // live balls held back during a replay; null once the fan is live
  alive: boolean;
}

interface Room {
  fans: Set<Fan>;
  lastSeq: number; // the newest ball sent to the room
  queue: Promise<void>; // makes balls go out one at a time, in order
}

/** Sends every ball to every fan of a match, and replays the ones a returning fan missed. */
export async function createHub(pool: pg.Pool, server: Server) {
  const rooms = new Map<string, Room>();
  for (const match of await listMatches(pool)) {
    rooms.set(match.id, { fans: new Set(), lastSeq: match.lastSeq, queue: Promise.resolve() });
  }

  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024, perMessageDeflate: false });

  server.on('upgrade', (req, socket, head) => {
    const refuse = (status: string) => socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
    socket.on('error', () => socket.destroy());

    const url = URL.parse(req.url ?? '', 'http://localhost');
    if (url?.pathname !== '/ws') return refuse('404 Not Found');
    const room = rooms.get(url.searchParams.get('matchId') ?? '');
    if (!room) return refuse('404 Not Found');
    const since = url.searchParams.get('since');
    if (since && !/^\d{1,15}$/.test(since)) return refuse('400 Bad Request');

    wss.handleUpgrade(req, socket, head, (ws) =>
      void join(ws, room, url.searchParams.get('matchId')!, since ? Number(since) : null));
  });

  async function join(socket: WebSocket, room: Room, matchId: string, since: number | null) {
    // A fan with no since, or one from the future, starts at the current ball.
    const lastSeq = Math.min(since ?? Infinity, room.lastSeq);
    const fan: Fan = { socket, lastSeq, waiting: [], alive: true };
    socket.on('pong', () => { fan.alive = true; });
    socket.on('error', () => socket.terminate());
    socket.on('close', () => room.fans.delete(fan));

    // The order matters. Join first and hold live balls back, then replay from the database, then
    // release the held balls. A ball bowled during the replay is in one list or both, never neither.
    room.fans.add(fan);
    try {
      if (since !== null) for (const ball of await ballsSince(pool, matchId, lastSeq)) send(fan, ball);
      const held = fan.waiting!;
      fan.waiting = null;
      for (const ball of held) send(fan, ball);
    } catch (err) {
      console.error('replay failed:', (err as Error).message);
      socket.close(1011, 'Replay failed, please reconnect');
    }
  }

  function send(fan: Fan, ball: LiveBall, text = JSON.stringify(ball)) {
    if (ball.seq <= fan.lastSeq) return; // already sent, for example by the replay
    if (fan.socket.readyState !== WebSocket.OPEN) return;
    // Drop a fan who cannot keep up, so they do not use up the memory. They reconnect with since.
    if (fan.socket.bufferedAmount > MAX_UNSENT_BYTES) return fan.socket.terminate();
    fan.lastSeq = ball.seq;
    fan.socket.send(text);
  }

  /** Call after a ball is saved. Safe to call out of order: a skipped ball is fetched first. */
  function publish(ball: LiveBall): Promise<void> {
    const room = rooms.get(ball.matchId);
    if (!room) return Promise.resolve();
    room.queue = room.queue.then(async () => {
      if (ball.seq <= room.lastSeq) return;
      // Two balls saved close together can arrive swapped. Seq numbers have no gaps, so if one is
      // missing here it is already in the database.
      const balls = ball.seq === room.lastSeq + 1 ? [ball] : await ballsSince(pool, ball.matchId, room.lastSeq);
      for (const next of balls) {
        room.lastSeq = next.seq;
        const text = JSON.stringify(next); // once per ball, not once per fan
        for (const fan of room.fans) {
          if (fan.waiting) fan.waiting.push(next);
          else send(fan, next, text);
        }
      }
    }).catch((err: Error) => console.error('publish failed, the next ball will catch up:', err.message));
    return room.queue;
  }

  // Phones that lose signal do not say goodbye. Ping everyone, and drop those who miss a round.
  const heartbeat = setInterval(() => {
    for (const { fans } of rooms.values()) {
      for (const fan of fans) {
        if (!fan.alive) { fan.socket.terminate(); continue; }
        fan.alive = false;
        fan.socket.ping();
      }
    }
  }, HEARTBEAT_MS);

  function close() {
    clearInterval(heartbeat);
    // 1001 means "going away". Fans reconnect to the new server with their last seq.
    for (const { fans } of rooms.values()) for (const fan of fans) fan.socket.close(1001, 'Server restarting');
  }

  return { publish, close };
}

export type Hub = Awaited<ReturnType<typeof createHub>>;
