import { useEffect, useState } from 'react';
import type { LiveBall } from '../../src/matches.js';
import type { GuessSplit as Split } from '../../src/predictions.js';
import { api } from './api.js';
import { BUCKETS } from './Predict.js';

/** How the crowd guessed the over being bowled. The server gives it out only once that over has started. */
export function GuessSplit({ matchId, last }: { matchId: string; last: LiveBall }) {
  const [split, setSplit] = useState<Split | null>(null);
  const overKey = `${last.round}.${last.innings}.${last.over}`;

  useEffect(() => {
    let stale = false;
    api<{ split: Split | null }>(`/matches/${matchId}/predictions/split`)
      .then((r) => { if (!stale) setSplit(r.split); }, (err) => console.error('no guess split:', err.message)); // an extra: the page works without it
    return () => { stale = true; };
  }, [matchId, overKey]);

  const total = split ? BUCKETS.reduce((n, b) => n + (split.counts[b] ?? 0), 0) : 0;
  if (!split || !total) return null;
  return (
    <section className="panel" aria-labelledby="split">
      <h2 id="split">How fans guessed over {split.over + 1}</h2>
      <ul className="split">
        {BUCKETS.map((b) => {
          const share = Math.round(((split.counts[b] ?? 0) * 100) / total);
          return <li key={b}><span>{b.replace('-', '–')} runs</span><meter min={0} max={100} value={share} aria-label={`${b} runs`} /><strong>{share}%</strong></li>;
        })}
      </ul>
      <p className="hint">{total} guess{total === 1 ? '' : 'es'}</p>
    </section>
  );
}
