import { useEffect, useRef, useState } from 'react';
import type { LiveBall } from '../../src/matches.js';
import type { Bucket, Prediction } from '../../src/predictions.js';
import { api, ApiError, type Session } from './api.js';
import { openOver, overSoFar } from './feed.js';

export const BUCKETS: Bucket[] = ['0-5', '6-10', '11+'];

export function Predict({ matchId, session, balls, last, oversPerInnings, scoredAt, onGuess, onExpired, beside = false }: {
  matchId: string; session: Session; balls: LiveBall[]; last: LiveBall; oversPerInnings: number;
  scoredAt: unknown; // changes each time points were given out
  onGuess: () => void; onExpired: () => void;
  beside?: boolean; // shown next to the ball feed, where it must not pull the keyboard to itself
}) {
  const [mine, setMine] = useState<Prediction[]>([]); // newest first
  const [error, setError] = useState('');
  const [sending, setSending] = useState<Bucket | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const path = `/matches/${matchId}/predictions`;

  const open = openOver(last, oversPerInnings);
  const guess = mine.find((p) => p.round === open?.round && p.innings === open.innings && p.over === open.over);
  const chosen = guess?.bucket ?? sending;

  // The login form has just gone, so take the keyboard to what replaced it.
  useEffect(() => { if (!beside && document.activeElement === document.body) heading.current?.focus(); }, []);

  function failed(err: unknown) {
    if (err instanceof ApiError && err.status === 401) return onExpired();
    setError((err as Error).message);
  }

  useEffect(() => {
    let stale = false;
    api<{ predictions: Prediction[] }>(path, { token: session.token })
      .then((r) => { if (!stale) setMine(r.predictions); }, (err) => { if (!stale) failed(err); });
    return () => { stale = true; };
  }, [path, session.token, scoredAt]);

  async function send(bucket: Bucket) {
    if (!open || chosen) return;
    setSending(bucket);
    setError('');
    try {
      const { prediction } = await api<{ prediction: Prediction }>(path, {
        token: session.token, body: { innings: open.innings, over: open.over, bucket },
      });
      setMine((list) => [prediction, ...list.filter((p) => p.round !== prediction.round || p.innings !== prediction.innings || p.over !== prediction.over)]);
      onGuess();
    } catch (err) {
      failed(err);
    } finally {
      setSending(null);
    }
  }

  const ballsLeft = last.overComplete || last.inningsComplete ? 0 : 6 - last.ball;
  const scored = mine.find((p) => p.points !== null);

  return (
    <section className="panel" aria-labelledby="predict">
      <h2 id="predict" ref={heading} tabIndex={-1}>{open ? `Runs in over ${open.over + 1}?` : 'Last over of the match'}</h2>
      {open ? (
        <>
          <p className="hint">
            {open.round !== last.round ? 'First over of the next match. ' : open.innings !== last.innings ? 'First over of the next innings. ' : ''}
            {ballsLeft ? `Closes in ${ballsLeft} ball${ballsLeft === 1 ? '' : 's'}, when the over starts.` : 'Closes on the next ball.'}
          </p>
          <div className="buckets" role="group" aria-labelledby="predict">
            {BUCKETS.map((b) => (
              // aria-disabled, not disabled: a disabled button would drop the keyboard focus.
              <button key={b} type="button" aria-pressed={chosen === b} aria-disabled={chosen !== null} onClick={() => void send(b)}>
                {b.replace('-', '–')} <small>runs</small>
              </button>
            ))}
          </div>
          <p className="hint" role="status">
            {guess ? `Your guess is in: ${guess.bucket.replace('-', '–')} runs.` : 'One guess for each over. 10 points for the right range, 3 for the one beside it.'}
          </p>
        </>
      ) : <p className="hint">Guessing opens again as soon as the next match begins.</p>}
      {error && <p className="error" role="alert">{error}</p>}

      <p className="sr" role="status">{scored && `Innings ${scored.innings}, over ${scored.over + 1}: ${scored.points} points.`}</p>
      {mine.length > 0 && (
        <>
          <h3>Your guesses</h3>
          <ul className="guesses">
            {mine.slice(0, 5).map((p) => (
              <li key={`${p.round}.${p.innings}.${p.over}`}>
                <span>Innings {p.innings}, over {p.over + 1}</span>
                <span>{p.bucket.replace('-', '–')} runs</span>
                <strong className={p.points ? 'won' : ''}>{p.points === null ? 'Waiting' : p.points ? `+${p.points}` : '0'}</strong>
                {p.points === null && <span className="so-far">{overSoFar(balls, p)}</span>}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
