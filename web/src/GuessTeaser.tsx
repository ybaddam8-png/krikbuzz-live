import type { LiveBall } from '../../src/matches.js';
import { openOver } from './feed.js';
import { BUCKETS } from './Predict.js';

/** The guess buttons, shown before a fan has logged in. Any of them opens Play, where the login is. */
export function GuessTeaser({ last, oversPerInnings, onPick }: { last: LiveBall; oversPerInnings: number; onPick: () => void }) {
  const open = openOver(last, oversPerInnings);
  if (!open) return null;
  return (
    <section className="panel" aria-labelledby="teaser">
      <h2 id="teaser">Runs in over {open.over + 1}?</h2>
      <p className="hint">10 points for the right range, 3 for the one beside it.</p>
      <div className="buckets" role="group" aria-labelledby="teaser">
        {BUCKETS.map((b) => <button key={b} type="button" onClick={onPick}>{b.replace('-', '–')} <small>runs</small></button>)}
      </div>
      <button type="button" className="primary" onClick={onPick}>Log in to guess</button>
    </section>
  );
}
