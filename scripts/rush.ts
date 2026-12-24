// A crowd arriving together: every fan asks for the match, then replays it over a socket, as the
// page does. Usage: npm run rush -- <url> [fans]
import { clockOffset, connect } from './fans.js';

const base = new URL(process.argv[2] ?? 'http://localhost:8080');
const FANS = Number(process.argv[3] ?? 1000);

await clockOffset(base); // also wakes the server
const started = performance.now();
let balls = 0;
let failed = 0;
let broken = 0; // fans whose balls had one missing or repeated
const times = await Promise.all(Array.from({ length: FANS }, async () => {
  try {
    const { match } = (await (await fetch(new URL('/api/matches/demo', base))).json()) as { match: { firstSeq: number; lastSeq: number } };
    const fan = await connect(base, match.firstSeq - 1);
    const end = Date.now() + 60_000;
    while ((fan.balls.at(-1)?.seq ?? 0) < match.lastSeq) {
      if (Date.now() > end) throw new Error('gave up');
      await new Promise((r) => setTimeout(r, 20));
    }
    const took = performance.now() - started;
    fan.socket.terminate();
    balls += fan.balls.length;
    if (fan.balls.some((b, i) => b.seq !== match.firstSeq + i)) broken++;
    return took;
  } catch {
    failed++;
    return Infinity;
  }
}));
times.sort((a, b) => a - b);
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
console.log(`${FANS} fans at once, ${Math.round(balls / (FANS - failed))} balls each: half had the match after ${seconds(times[Math.floor(FANS / 2)]!)}, ` +
  `the last after ${seconds(times.at(-1)!)}. ${failed} failed, ${broken} with a ball missing or repeated.`);
process.exit(failed || broken ? 1 : 0);
