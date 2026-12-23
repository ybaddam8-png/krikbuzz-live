import type { Server } from 'node:http';
import pg from 'pg';
import { WebSocket, WebSocketServer } from 'ws';
import { EVENT_CHANNEL } from './db.js';
import { ballsSince, listMatches, type LiveBall } from './matches.js';
import { leaderboard } from './predictions.js';
import { subscribeToRedis } from './redis.js';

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
export async function createHub(pool: pg.Pool, server: Server, connectionString: string, redisUrl?: string) {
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

  type FanEvent = LiveBall | { type: 'leaderboard' | 'chat' | 'chat-removed' | 'summary'; matchId: string };

  function onEvent(event: FanEvent) {
    const room = rooms.get(event.matchId);
    if (!room) return;
    if (event.type === 'ball') return publish(room, event);
    inOrder(room, async () => {
      // A leaderboard is too big for a notice, so each server reads the new one itself.
      const extra = event.type === 'leaderboard' ? { leaderboard: await leaderboard(pool, event.matchId) } : {};
      const text = JSON.stringify({ ...event, ...extra });
      for (const { socket } of room.fans) if (socket.readyState === WebSocket.OPEN) socket.send(text);
    });
  }

  /** Send a ball to the room. If any before it were missed, fetch and send those first. */
  function publish(room: Room, ball: LiveBall) {
    inOrder(room, async () => {
      if (ball.seq <= room.lastSeq) return;
      if (ball.seq === room.lastSeq + 1) sendToRoom(room, ball);
      else await catchUp(ball.matchId, room);
    });
  }

  // Balls bowled while nobody was listening are in the database.
  function catchUpAll() {
    for (const [id, room] of rooms) inOrder(room, () => catchUp(id, room));
  }

  async function catchUp(matchId: string, room: Room) {
    for (const ball of await ballsSince(pool, matchId, room.lastSeq)) sendToRoom(room, ball);
  }

  function inOrder(room: Room, task: () => Promise<void>) {
    room.queue = room.queue.then(task)
      .catch((err: Error) => console.error('sending failed, the next ball will catch up:', err.message));
  }

  function sendToRoom(room: Room, ball: LiveBall) {
    room.lastSeq = ball.seq;
    const text = JSON.stringify(ball); // once per ball, not once per fan
    for (const fan of room.fans) {
      if (fan.waiting) fan.waiting.push(ball);
      else send(fan, ball, text);
    }
  }

  // Every server listens to Postgres or Redis, so fans get each ball no matter which server bowled it.
  let listener: pg.Client | null = null;
  let closed = false;

  async function listen() {
    const client = new pg.Client({ connectionString, connectionTimeoutMillis: 5000, query_timeout: 5000 });
    let lost = false;
    const reconnect = () => {
      if (lost) return;
      lost = true;
      listener = null;
      client.end().catch(() => {});
      if (!closed) setTimeout(() => void listen(), 1000);
    };
    client.on('error', reconnect);
    client.on('end', reconnect);
    client.on('notification', (n) => onEvent(JSON.parse(n.payload!)));
    try {
      await client.connect();
      await client.query(`LISTEN ${EVENT_CHANNEL}`);
      if (closed) return reconnect();
      listener = client;
      catchUpAll();
    } catch (err) {
      console.error('cannot listen for balls, will retry:', (err as Error).message);
      reconnect();
    }
  }
  let unsubscribe: (() => void) | undefined;
  if (redisUrl) {
    unsubscribe = await subscribeToRedis(redisUrl, (text) => onEvent(JSON.parse(text)), catchUpAll);
    catchUpAll();
  } else await listen();

  // Phones that lose signal do not say goodbye. Ping everyone, and drop those who miss a round.
  const heartbeat = setInterval(() => {
    // The same goes for the database: a query that times out ends the connection, and we reconnect.
    const checked = listener;
    checked?.query('SELECT 1').catch((err: Error) => checked.emit('error', err));
    for (const { fans } of rooms.values()) {
      for (const fan of fans) {
        if (!fan.alive) { fan.socket.terminate(); continue; }
        fan.alive = false;
        fan.socket.ping();
      }
    }
  }, HEARTBEAT_MS);

  function close() {
    closed = true;
    clearInterval(heartbeat);
    listener?.end().catch(() => {});
    unsubscribe?.();
    // 1001 means "going away". Fans reconnect to the new server with their last seq.
    for (const { fans } of rooms.values()) for (const fan of fans) fan.socket.close(1001, 'Server restarting');
  }

  return { close };
}

export type Hub = Awaited<ReturnType<typeof createHub>>;
