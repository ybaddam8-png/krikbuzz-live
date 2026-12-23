// A long run against a real server: many fans stay for half an hour, and some lose their
// connection every minute. Every ball is checked, and the raw results are written to a folder.
// Usage: npm run live-run -- <url> [fans] [minutes] [folder]
import { mkdirSync, writeFileSync } from 'node:fs';
import { clockOffset, connect, type Fan } from './fans.js';

const base = new URL(process.argv[2] ?? 'http://localhost:8080');
const FANS = Number(process.argv[3] ?? 50);
const MINUTES = Number(process.argv[4] ?? 30);
const FOLDER = process.argv[5] ?? 'evidence';
const DROPPED = Math.min(10, FANS);
const EVERY_MS = 60_000; // how often some fans are cut off
const AWAY_MS = 8_000; // about three balls

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const { offset, trip } = await clockOffset(base);
const startedAt = new Date().toISOString();

// Each fan's balls across all of its connections, and the delay of every ball that arrived live.
interface Seat { fan: Fan; seqs: number[]; taken: number; connectedAt: number; drops: number }
const delays = new Map<number, number[]>();
const seats: Seat[] = await Promise.all(Array.from({ length: FANS }, async () =>
  ({ fan: await connect(base), seqs: [], taken: 0, connectedAt: Date.now() + offset, drops: 0 })));

/** Move what a fan has received into its record. A ball bowled while it was away was replayed, not late. */
function collect(seat: Seat) {
  for (const ball of seat.fan.balls.slice(seat.taken)) {
    seat.seqs.push(ball.seq);
    if (ball.at >= seat.connectedAt) (delays.get(ball.seq) ?? delays.set(ball.seq, []).get(ball.seq)!).push(ball.arrived + offset - ball.at);
  }
  seat.taken = seat.fan.balls.length;
}

const problems: string[] = [];
console.log(`${FANS} fans connected to ${base.host}, round trip ${trip} ms. Running for ${MINUTES} minutes...`);
const end = Date.now() + MINUTES * 60_000;
let next = 0;
let lost = 0; // closed by the server or the network, not by us
while (Date.now() < end) {
  await sleep(Math.min(EVERY_MS - AWAY_MS, end - Date.now()));
  if (Date.now() >= end) break;
  const leavers = Array.from({ length: DROPPED }, () => seats[next++ % FANS]!);
  for (const seat of leavers) { collect(seat); seat.fan.socket.terminate(); }
  await sleep(AWAY_MS);
  for (const seat of seats.filter((s) => !leavers.includes(s) && s.fan.socket.readyState !== s.fan.socket.OPEN)) {
    collect(seat);
    leavers.push(seat);
    lost++;
  }
  await Promise.all(leavers.map(async (seat) => {
    try {
      const since = seat.seqs.at(-1);
      seat.connectedAt = Date.now() + offset;
      seat.fan = await connect(base, since);
      seat.taken = 0;
      seat.drops++;
    } catch (err) {
      problems.push(`a fan could not reconnect: ${(err as Error).message}`);
    }
  }));
  seats.forEach(collect);
  console.log(`${new Date().toISOString()} ball ${Math.max(...seats.map((s) => s.seqs.at(-1) ?? 0))}, ${seats.reduce((n, s) => n + s.drops, 0)} reconnects so far`);
}
await sleep(5_000);
seats.forEach(collect);
seats.forEach((s) => s.fan.socket.terminate());

let missing = 0, repeated = 0, disordered = 0;
for (const { seqs } of seats) {
  const unique = new Set(seqs);
  repeated += seqs.length - unique.size;
  disordered += seqs.filter((seq, i) => i > 0 && seq < seqs[i - 1]!).length;
  if (unique.size) missing += Math.max(...seqs) - Math.min(...seqs) + 1 - unique.size;
}
const lastSeqs = seats.map((s) => s.seqs.at(-1) ?? 0);
const behind = lastSeqs.filter((seq) => seq < Math.max(...lastSeqs) - 1).length;

const all = [...delays.values()].flat().sort((a, b) => a - b);
const at = (p: number) => Math.round(all[Math.min(all.length - 1, Math.floor(all.length * p))]!);
const slow = all.filter((d) => !(d < 1000)).length;
if (missing) problems.push(`${missing} balls missing`);
if (repeated) problems.push(`${repeated} balls repeated`);
if (disordered) problems.push(`${disordered} balls out of order`);
if (behind) problems.push(`${behind} fans stopped receiving`);
if (slow) problems.push(`${slow} deliveries took 1 second or more`);

const summary = {
  server: base.host, startedAt, minutes: MINUTES, fans: FANS,
  balls: delays.size, deliveries: seats.reduce((n, s) => n + s.seqs.length, 0),
  reconnects: seats.reduce((n, s) => n + s.drops, 0), lostWithoutBeingCut: lost,
  missing, repeated, outOfOrder: disordered,
  liveDelayMs: { median: at(0.5), p99: at(0.99), slowest: at(1), oneSecondOrMore: slow },
  clockRoundTripMs: trip, problems,
};
const name = `${FOLDER}/live-run-${startedAt.slice(0, 16).replace(':', '')}`;
mkdirSync(FOLDER, { recursive: true });
writeFileSync(`${name}.json`, `${JSON.stringify(summary, null, 2)}\n`);
writeFileSync(`${name}.csv`, ['seq,fans_who_got_it_live,median_delay_ms,slowest_delay_ms',
  ...[...delays].sort(([a], [b]) => a - b).map(([seq, list]) => {
    const sorted = [...list].sort((a, b) => a - b);
    return `${seq},${sorted.length},${Math.round(sorted[Math.floor(sorted.length / 2)]!)},${Math.round(sorted.at(-1)!)}`;
  })].join('\n') + '\n');
console.log(JSON.stringify(summary, null, 2));
console.log(`${problems.length ? 'FAILED' : 'PASSED'}: written to ${name}.json and .csv`);
process.exit(problems.length ? 1 : 0);
