import type { LiveBall } from '../../src/matches.js';
import { markOf } from './ballText.js';
import { caughtUp } from './feed.js';
import type { Drill } from './useMatch.js';

/** Lets anyone cut this screen off on purpose and see that every missed ball comes back. */
export function ReconnectTest({ balls, drill, onStart }: { balls: LiveBall[]; drill: Drill | null; onStart: () => void }) {
  const result = drill?.to === undefined ? null : caughtUp(balls, { from: drill.from, to: drill.to });
  return (
    <section className="panel drill">
      <button type="button" onClick={onStart} disabled={drill !== null && !result}>Test reconnect</button>
      <p className="hint" role="status">
        {!drill && 'Cuts this screen off for 11 seconds, then fetches the balls it missed.'}
        {drill && !result && 'Disconnected on purpose. The match carries on without this screen for 11 seconds.'}
        {result && `Rejoined. ${result.got.length} missed balls arrived (numbers ${result.got[0]?.seq} to ${drill!.to}), ${result.whole ? 'none missing or repeated' : 'but some are missing'}.`}
      </p>
      {result && (
        <ol aria-label="Balls that arrived">
          {result.got.map((b, i) => {
            const mark = markOf(b);
            return (
              <li key={b.seq} style={{ animationDelay: `${i * 150}ms` }}>
                <span className={`mark ${mark.tone}`}><span aria-hidden>{mark.short}</span><span className="sr">{mark.words}</span></span>
                {b.over}.{b.ball}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
