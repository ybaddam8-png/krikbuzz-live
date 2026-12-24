import type { LiveBall } from '../../src/matches.js';

export const pointOf = (b: LiveBall) => `innings ${b.innings}, over ${b.over}.${b.ball}`;

/** Steps the screen back through the match. `onGo(null)` returns to live. */
export function Rewind({ balls, index, onGo }: { balls: LiveBall[]; index: number; onGo: (seq: number | null) => void }) {
  const go = (i: number) => onGo(i >= balls.length - 1 ? null : balls[Math.max(i, 0)]!.seq);
  return (
    <div className="rewind">
      <button type="button" aria-label="Back one ball" onClick={() => go(index - 1)}>‹</button>
      <label><span>Rewind the match</span>
        <input type="range" min={0} max={balls.length - 1} value={index} aria-valuetext={pointOf(balls[index]!)}
          onChange={(e) => go(Number(e.target.value))} />
      </label>
      <button type="button" aria-label="Forward one ball" onClick={() => go(index + 1)}>›</button>
    </div>
  );
}
