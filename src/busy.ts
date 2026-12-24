// What to switch off when the server cannot keep up: chat first, then the crowd split, then Ask.
// The score never switches off.
import { monitorEventLoopDelay } from 'node:perf_hooks';

// How late the server is running its own work, on average. An idle server is under 5 ms late.
const LAG_MS = [200, 400, 800];
const EVERY_MS = 5000;
const RESOLUTION_MS = 20;

/** How many things to switch off for this much lag. */
export const levelFor = (lagMs: number) => LAG_MS.filter((limit) => lagMs >= limit).length;

/** Watch this process, and return a function that says how many things are off now. */
export function watchLoad() {
  const delay = monitorEventLoopDelay({ resolution: RESOLUTION_MS });
  delay.enable();
  let level = 0;
  setInterval(() => {
    const lag = delay.mean / 1e6 - RESOLUTION_MS;
    const next = levelFor(lag);
    if (next !== level) console.warn(`load: ${Math.round(lag)} ms behind, switch-off level ${next}`);
    level = next;
    delay.reset();
  }, EVERY_MS).unref();
  return () => level;
}
