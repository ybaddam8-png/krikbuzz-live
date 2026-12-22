// Checks a running server the way the judges will: many fans at once, then a reconnect.
// Usage: npm run load -- <url> [fans] [balls]
import { WebSocket } from 'ws';

const base = new URL(process.argv[2] ?? 'http://localhost:8080');
const FANS = Number(process.argv[3] ?? 50);
const BALLS = Number(process.argv[4] ?? 8);
const DROPPED = Math.min(10, FANS);

interface Ball { seq: number; at: number }
interface Client { socket: WebSocket; balls: (Ball & { arrived: number })[] }

/** How far the server clock is ahead of ours, from the quickest of five round trips. */
async function clockOffset() {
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

function connect(since?: number): Promise<Client> {
  const url = new URL('/ws?matchId=demo', base);
  url.protocol = base.protocol.replace('http', 'ws');
  if (since !== undefined) url.searchParams.set('since', String(since));
  const client: Client = { socket: new WebSocket(url), balls: [] };
  client.socket.on('message', (data) => {
    const message = JSON.parse(String(data));
    if (message.type === 'ball') client.balls.push({ seq: message.seq, at: message.at, arrived: Date.now() });
  });
  return new Promise((resolve, reject) => {
    client.socket.once('open', () => resolve(client));
    client.socket.once('error', reject);
  });
}

async function until(done: () => boolean, seconds: number, what: string) {
  const end = Date.now() + seconds * 1000;
  while (!done()) {
    if (Date.now() > end) throw new Error(`Gave up after ${seconds} s waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

const problems: string[] = [];
const { offset, trip } = await clockOffset();
const fans = await Promise.all(Array.from({ length: FANS }, () => connect()));
console.log(`${FANS} fans connected to ${base.host}, round trip ${trip} ms. Watching ${BALLS} balls...`);

// Start from a ball that everyone was connected for.
await until(() => fans.every((f) => f.balls.length > 0), 15, 'the first ball');
const first = Math.max(...fans.map((f) => f.balls[0]!.seq));
await until(() => fans.every((f) => f.balls.at(-1)!.seq >= first + BALLS - 1), BALLS * 4 + 10, 'every fan to get every ball');

const delays: number[] = [];
for (let seq = first; seq < first + BALLS; seq++) {
  for (const [i, fan] of fans.entries()) {
    const copies = fan.balls.filter((b) => b.seq === seq);
    if (copies.length !== 1) problems.push(`fan ${i} got ball ${seq} ${copies.length} times`);
    if (copies[0]) delays.push(copies[0].arrived + offset - copies[0].at);
  }
}
delays.sort((a, b) => a - b);
const at = (p: number) => Math.round(delays[Math.min(delays.length - 1, Math.floor(delays.length * p))]!);
console.log(`Delay from bowled to received: median ${at(0.5)} ms, 99% ${at(0.99)} ms, slowest ${at(1)} ms`);
// Written this way round so that a delay that could not be measured (NaN) fails too.
if (!delays.every((d) => d < 1000)) problems.push('a ball took 1 second or more, or had no time on it');

const leavers = fans.slice(0, DROPPED);
const stayer = fans[FANS - 1]!;
const leftAt = leavers.map((f) => { f.socket.terminate(); return f.balls.at(-1)!.seq; });
console.log(`${DROPPED} fans lost their connection. Waiting for 3 balls...`);
await until(() => stayer.balls.at(-1)!.seq >= Math.max(...leftAt) + 3, 20, 'three balls');
const back = await Promise.all(leftAt.map((seq) => connect(seq)));
const goal = stayer.balls.at(-1)!.seq + 2; // the replay and two live balls
await until(() => back.every((f) => (f.balls.at(-1)?.seq ?? 0) >= goal), 20, 'the returning fans to catch up');
for (const [i, fan] of back.entries()) {
  const wrong = fan.balls.findIndex((b, n) => b.seq !== leftAt[i]! + 1 + n);
  if (wrong !== -1) problems.push(`returning fan ${i} expected ball ${leftAt[i]! + 1 + wrong}, got ${fan.balls[wrong]!.seq}`);
}
console.log(`${DROPPED} fans came back and caught up to ball ${goal}`);

for (const p of problems) console.error(`PROBLEM: ${p}`);
console.log(problems.length ? 'FAILED' : 'PASSED: no ball missing, repeated or out of order');
process.exit(problems.length ? 1 : 0);
