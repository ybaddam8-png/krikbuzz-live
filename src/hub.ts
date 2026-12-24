import type { Server } from 'node:http';
import pg from 'pg';
import { WebSocket, WebSocketServer } from 'ws';
import type { ChatMessage } from './chat.js';
import { EVENT_CHANNEL } from './db.js';
import { ballsSince, listMatches, type LiveBall } from './matches.js';
import { leaderboard, matchBoard } from './predictions.js';
import { subscribeToRedis } from './redis.js';

const HEARTBEAT_MS = 25_000;
const MAX_UNSENT_BYTES = 4_000_000;
const RECENT_BALLS = 600; // more than a whole match, about 400 KB
const CHAT_EVERY_MS = 500;
const CHAT_AT_ONCE = 20; // in a crowd that types faster, each group holds the newest
const LARGE_ROOM = 500; // beyond this, fans are asked to come back spread out

interface Fan {
  socket: WebSocket;
  lastSeq: number; // the newest ball this fan has been sent
  waiting: LiveBall[] | null; // live balls held back during a replay; null once the fan is live
  alive: boolean;
}

interface Room {
  fans: Set<Fan>;
  lastSeq: number; // the newest ball sent to the room
  recent: { ball: LiveBall; text: string }[]; // the newest balls in order with no gap, ready to send again
  chats: ChatMessage[]; // waiting for the next group
  crowded: boolean; // the room has been told to spread out
  queue: Promise<void>; // makes balls go out one at a time, in order
}

/** Sends every ball to every fan of a match, and replays the ones a returning fan missed. */
export async function createHub(pool: pg.Pool, server: Server, connectionString: string, redisUrl?: string, largeRoom = LARGE_ROOM) {
  const rooms = new Map<string, Room>();
  for (const match of await listMatches(pool)) {
    const recent = (await ballsSince(pool, match.id, match.lastSeq - RECENT_BALLS)).map((ball) => ({ ball, text: JSON.stringify(ball) }));
    const lastSeq = recent.at(-1)?.ball.seq ?? match.lastSeq; // a ball may have been bowled meanwhile
    rooms.set(match.id, { fans: new Set(), lastSeq, recent, chats: [], crowded: false, queue: Promise.resolve() });
  }
  // How long a fan of this room should spread their return over, so they do not all arrive together.
  const spreadFor = (room: Room) => (room.fans.size > largeRoom ? Math.min(room.fans.size * 2, 30_000) : 0);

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

  /** The balls after `since` from memory, or null if memory does not go back that far or may be behind. */
  function recent(matchId: string, since: number): LiveBall[] | null {
    const room = rooms.get(matchId);
    const oldest = room?.recent[0]?.ball.seq;
    if (!room || oldest === undefined || since < oldest - 1 || !hearing()) return null;
    return room.recent.slice(since - oldest + 1).map((r) => r.ball);
  }

  async function join(socket: WebSocket, room: Room, matchId: string, since: number | null) {
    // A fan with no since, or one from the future, starts at the current ball.
    const lastSeq = Math.min(since ?? Infinity, room.lastSeq);
    const fan: Fan = { socket, lastSeq, waiting: [], alive: true };
    socket.on('pong', () => { fan.alive = true; });
    socket.on('error', () => socket.terminate());
    socket.on('close', () => room.fans.delete(fan));

    // Usually everything a fan missed is in memory. Nothing here waits, so no ball can slip in between.
    const oldest = room.recent[0]?.ball.seq;
    if (since !== null && oldest !== undefined && lastSeq >= oldest - 1 && hearing()) {
      fan.waiting = null;
      room.fans.add(fan);
      greet(room, socket);
      for (const { ball, text } of room.recent.slice(lastSeq - oldest + 1)) send(fan, ball, text);
      return;
    }

    // The order matters. Join first and hold live balls back, then replay from the database, then
    // release the held balls. A ball bowled during the replay is in one list or both, never neither.
    room.fans.add(fan);
    greet(room, socket);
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

  function greet(room: Room, socket: WebSocket) {
    const spreadMs = spreadFor(room);
    if (spreadMs && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'crowd', spreadMs }));
  }

  function toRoom(room: Room, text: string) {
    for (const { socket } of room.fans) if (socket.readyState === WebSocket.OPEN) socket.send(text);
  }

  function send(fan: Fan, ball: LiveBall, text = JSON.stringify(ball)) {
    if (ball.seq <= fan.lastSeq) return; // already sent, for example by the replay
    if (fan.socket.readyState !== WebSocket.OPEN) return;
    // Drop a fan who cannot keep up, so they do not use up the memory. They reconnect with since.
    if (fan.socket.bufferedAmount > MAX_UNSENT_BYTES) return fan.socket.terminate();
    fan.lastSeq = ball.seq;
    fan.socket.send(text);
  }

  type FanEvent =
    | LiveBall
    | { type: 'chat'; matchId: string; message?: ChatMessage }
    | { type: 'chat-removed'; matchId: string; id: string }
    | { type: 'leaderboard' | 'summary'; matchId: string };

  function onEvent(event: FanEvent) {
    const room = rooms.get(event.matchId);
    if (!room) return;
    if (event.type === 'ball') return publish(room, event);
    if (event.type === 'chat') {
      if (event.message) room.chats = [...room.chats, event.message].slice(-CHAT_AT_ONCE);
      return;
    }
    // A message taken down while it waited for its group must not go out at all.
    if (event.type === 'chat-removed') room.chats = room.chats.filter((m) => m.id !== event.id);
    inOrder(room, async () => {
      // A leaderboard is too big for a notice, so each server reads the new one itself.
      const extra = event.type === 'leaderboard' ? { leaderboard: await leaderboard(pool, event.matchId), thisMatch: await matchBoard(pool, event.matchId) } : {};
      toRoom(room, JSON.stringify({ ...event, ...extra }));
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
    if (room.recent.length && room.recent.at(-1)!.ball.seq !== ball.seq - 1) room.recent = [];
    room.recent.push({ ball, text });
    if (room.recent.length > RECENT_BALLS) room.recent.shift();
    for (const fan of room.fans) {
      if (fan.waiting) fan.waiting.push(ball);
      else send(fan, ball, text);
    }
  }

  // Every server listens to Postgres or Redis, so fans get each ball no matter which server bowled it.
  let listener: pg.Client | null = null;
  let closed = false;
  // While Postgres cannot be heard, memory may be behind, so replays go to the database.
  const hearing = () => Boolean(redisUrl) || listener !== null;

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

  const chatting = setInterval(() => {
    for (const [matchId, room] of rooms) {
      if (!room.chats.length) continue;
      toRoom(room, JSON.stringify({ type: 'chats', matchId, messages: room.chats }));
      room.chats = [];
    }
  }, CHAT_EVERY_MS);

  // Phones that lose signal do not say goodbye. Ping everyone, and drop those who miss a round.
  const heartbeat = setInterval(() => {
    // The same goes for the database: a query that times out ends the connection, and we reconnect.
    const checked = listener;
    checked?.query('SELECT 1').catch((err: Error) => checked.emit('error', err));
    for (const room of rooms.values()) {
      const spreadMs = spreadFor(room);
      if (spreadMs || room.crowded) toRoom(room, JSON.stringify({ type: 'crowd', spreadMs }));
      room.crowded = spreadMs > 0;
      for (const fan of room.fans) {
        if (!fan.alive) { fan.socket.terminate(); continue; }
        fan.alive = false;
        fan.socket.ping();
      }
    }
  }, HEARTBEAT_MS);

  function close() {
    closed = true;
    clearInterval(heartbeat);
    clearInterval(chatting);
    listener?.end().catch(() => {});
    unsubscribe?.();
    // 1001 means "going away". Fans reconnect to the new server with their last seq.
    for (const { fans } of rooms.values()) for (const fan of fans) fan.socket.close(1001, 'Server restarting');
  }

  return { close, recent };
}

export type Hub = Awaited<ReturnType<typeof createHub>>;
