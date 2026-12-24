import { useCallback, useEffect, useState } from 'react';
import type { LiveBall } from '../../src/matches.js';
import type { LeaderboardRow } from '../../src/predictions.js';
import { api, type Session } from './api.js';
import { AuthForm } from './AuthForm.js';
import { GuessSplit } from './GuessSplit.js';
import { Predict } from './Predict.js';

export function Play({ matchId, session, balls, last, oversPerInnings, pushed, isLive, onLogin, onExpired }: {
  matchId: string; session: Session | null; balls: LiveBall[]; last: LiveBall; oversPerInnings: number;
  pushed: LeaderboardRow[] | null; // sent by the server each time points are given out
  isLive: boolean; onLogin: (session: Session) => void; onExpired: () => void;
}) {
  const [board, setBoard] = useState(pushed);
  const [failed, setFailed] = useState(false);
  const [own, setOwn] = useState<LeaderboardRow | null>(null);
  const me = session?.user.id;
  const token = session?.token;
  const inList = board?.some((row) => row.userId === me) ?? false;

  const load = useCallback(() => {
    setFailed(false);
    api<{ leaderboard: LeaderboardRow[] }>(`/matches/${matchId}/leaderboard`)
      .then((r) => setBoard(r.leaderboard), () => setFailed(true));
  }, [matchId]);

  useEffect(() => { if (pushed) setBoard(pushed); }, [pushed]);
  useEffect(() => { if (isLive) load(); }, [isLive, load]); // also after a reconnect, which may have missed an update
  // A fan below the list is fetched by themselves, again each time the list changes.
  useEffect(() => {
    if (!token || !board || inList) return;
    api<{ row: LeaderboardRow | null }>(`/matches/${matchId}/leaderboard/me`, { token })
      .then((r) => setOwn(r.row), () => {}); // the list is still worth showing without it
  }, [matchId, token, board, inList]);
  const below = !inList && own && own.userId === me ? own : null;
  const rows = board && below ? [...board, below] : board;

  return (
    <>
      {session ? (
        <Predict key={session.user.id} matchId={matchId} session={session} balls={balls} last={last} oversPerInnings={oversPerInnings}
          scoredAt={pushed} onGuess={load} onExpired={onExpired} />
      ) : <AuthForm title="Log in to predict" hint="Guess how many runs the next over brings, and climb the leaderboard." onLogin={onLogin} />}

      <GuessSplit matchId={matchId} last={last} />

      <section className="panel" aria-labelledby="board">
        <h2 id="board">Leaderboard</h2>
        {rows?.length ? (
          <table>
            <thead><tr><th scope="col">Fan</th><th scope="col">Right</th><th scope="col">Guesses</th><th scope="col">Points</th></tr></thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.userId} className={row.userId !== me ? undefined : row === below ? 'me below' : 'me'}>
                  <th scope="row"><span className="rank">{row.rank}</span>{row.name}{row.userId === me && ' (you)'}</th>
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
