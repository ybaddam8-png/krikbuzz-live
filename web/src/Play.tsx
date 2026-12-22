import { useCallback, useEffect, useState } from 'react';
import type { LiveBall } from '../../src/matches.js';
import type { LeaderboardRow } from '../../src/predictions.js';
import { api, type Session } from './api.js';
import { AuthForm } from './AuthForm.js';
import { Predict } from './Predict.js';

export function Play({ matchId, session, last, oversPerInnings, pushed, isLive, onSession }: {
  matchId: string; session: Session | null; last: LiveBall; oversPerInnings: number;
  pushed: LeaderboardRow[] | null; // sent by the server each time points are given out
  isLive: boolean; onSession: (session: Session | null) => void;
}) {
  const [board, setBoard] = useState(pushed);
  const [failed, setFailed] = useState(false);
  const [expired, setExpired] = useState(false);

  const load = useCallback(() => {
    setFailed(false);
    api<{ leaderboard: LeaderboardRow[] }>(`/matches/${matchId}/leaderboard`)
      .then((r) => setBoard(r.leaderboard), () => setFailed(true));
  }, [matchId]);

  useEffect(() => { if (pushed) setBoard(pushed); }, [pushed]);
  useEffect(() => { if (isLive) load(); }, [isLive, load]); // also after a reconnect, which may have missed an update

  return (
    <>
      {expired && !session && <p className="notice" role="status">Your login has run out. Please log in again.</p>}
      {session ? (
        <Predict key={session.user.id} matchId={matchId} session={session} last={last} oversPerInnings={oversPerInnings}
          scoredAt={pushed} onGuess={load} onExpired={() => { setExpired(true); onSession(null); }} />
      ) : <AuthForm onLogin={(s) => { setExpired(false); onSession(s); }} />}

      <section className="panel" aria-labelledby="board">
        <h2 id="board">Leaderboard</h2>
        {board?.length ? (
          <table>
            <thead><tr><th scope="col">Fan</th><th scope="col">Right</th><th scope="col">Guesses</th><th scope="col">Points</th></tr></thead>
            <tbody>
              {board.map((row) => (
                <tr key={row.userId} className={row.userId === session?.user.id ? 'me' : undefined}>
                  <th scope="row"><span className="rank">{row.rank}</span>{row.name}{row.userId === session?.user.id && ' (you)'}</th>
                  <td>{row.correct}</td><td>{row.predictions}</td><td><strong>{row.points}</strong></td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : board ? <p className="hint">Nobody has guessed yet. Be the first.</p>
          : !failed && <p className="hint" role="status">Loading the leaderboard…</p>}
        {failed && (
          <p className="error" role="alert">The leaderboard didn't load. <button type="button" className="link" onClick={load}>Try again</button></p>
        )}
      </section>
    </>
  );
}
