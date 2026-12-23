// What the load test and the long live run share: a fan's connection, and the server's clock.
import { WebSocket } from 'ws';

export interface Ball { seq: number; at: number }
export interface Fan { socket: WebSocket; balls: (Ball & { arrived: number })[] }

/** How far the server clock is ahead of ours, from the quickest of five round trips. */
export async function clockOffset(base: URL) {
  let best = { trip: Infinity, offset: 0 };
  for (let i = 0; i < 5; i++) {
    const sent = Date.now();
    const res = await fetch(new URL('/api/health', base));
    const trip = Date.now() - sent;
    const server = Number(res.headers.get('x-server-time'));
    if (!server) throw new Error('No X-Server-Time header. Deploy the latest version first.');
    if (trip < best.trip) best = { trip, offset: server - (sent + trip / 2) };
  }
  return best;
}

/** Connect to the demo match. `since` asks for every ball after that one. */
export function connect(base: URL, since?: number): Promise<Fan> {
  const url = new URL('/ws?matchId=demo', base);
  url.protocol = base.protocol.replace('http', 'ws');
  if (since !== undefined) url.searchParams.set('since', String(since));
  const fan: Fan = { socket: new WebSocket(url), balls: [] };
  fan.socket.on('message', (data) => {
    const message = JSON.parse(String(data));
    if (message.type === 'ball') fan.balls.push({ seq: message.seq, at: message.at, arrived: Date.now() });
  });
  return new Promise((resolve, reject) => {
    fan.socket.once('open', () => resolve(fan));
    fan.socket.once('error', reject);
  });
}
