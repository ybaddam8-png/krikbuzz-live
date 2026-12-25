import { useCallback, useEffect, useState } from 'react';
import type { LiveBall } from '../../src/matches.js';
import type { LeaderboardRow } from '../../src/predictions.js';
import { api, type Session } from './api.js';
import { AuthForm } from './AuthForm.js';
import { openOver, sameOver, type Guess } from './feed.js';
import { GuessSplit } from './GuessSplit.js';
import { Predict } from './Predict.js';
import { fetchBoards, type Boards } from './useMatch.js';

const VIEWS = ['This match', 'All time'] as const;

export function Play({ matchId, session, balls, last, oversPerInnings, pushed, picked, isLive, onLogin, onExpired }: {
  matchId: string; session: Session | null; balls: LiveBall[]; last: LiveBall; oversPerInnings: number;
  pushed: Boards | null; // sent by the server each time points are given out
  picked: Guess | null; // a range tapped before the login
  isLive: boolean; onLogin: (session: Session) => void; onExpired: () => void;
}) {
  const [boards, setBoards] = useState(pushed);
  const [view, setView] = useState<(typeof VIEWS)[number]>('This match');
  const [failed, setFailed] = useState(false);
  const [own, setOwn] = useState<{ view: string; row: LeaderboardRow | null } | null>(null);
  const [refused, setRefused] = useState(''); // why the picked range did not go in
  const me = session?.user.id;
  const token = session?.token;
  // Points of the last match are not this match's, so a new match starts with an empty board.
  const { thisMatch } = boards ?? {};
  const board = !boards ? null : view === 'All time' ? boards.leaderboard : thisMatch!.round === last.round ? thisMatch!.leaderboard : [];
  const inList = board?.some((row) => row.userId === me) ?? false;

  const load = useCallback(() => {
    setFailed(false);
    fetchBoards(matchId).then(setBoards, () => setFailed(true));
  }, [matchId]);

  useEffect(() => { if (pushed) setBoards(pushed); }, [pushed]);
  useEffect(() => { if (isLive) load(); }, [isLive, load]); // also after a reconnect, which may have missed an update
  // A fan below the list is fetched by themselves, again each time the list changes.
  useEffect(() => {
    if (!token || !boards || inList) return;
    api<{ row: LeaderboardRow | null }>(`/matches/${matchId}/leaderboard/me${view === 'All time' ? '' : '?match=current'}`, { token })
      .then((r) => setOwn({ view, row: r.row }), () => {}); // the list is still worth showing without it
  }, [matchId, token, boards, inList, view]);
  // With 50 fans in the list, this fan may be below it. With fewer, everyone is in it.
  const below = !inList && board?.length && own?.view === view && own.row?.userId === me ? own.row : null;
  const rows = board && below ? [...board, below] : board;

  /** After a login the picked range goes in, if its over is still open. The server has the final say. */
  async function enter(next: Session) {
    let why = '';
    if (picked && !sameOver(picked, openOver(last, oversPerInnings))) {
      why = 'Too late for that over, so your guess did not go in. Guess this one instead.';
    } else if (picked) {
      const { innings, over, bucket } = picked;
      await api(`/matches/${matchId}/predictions`, { token: next.token, body: { innings, over, bucket } })
        .then(load, (err: Error) => { why = err.message; });
    }
    setRefused(why);
    onLogin(next);
  }

  return (
    <>
      {session ? (
        <Predict key={session.user.id} matchId={matchId} session={session} balls={balls} last={last} oversPerInnings={oversPerInnings}
          scoredAt={pushed} refused={refused} onGuess={load} onExpired={onExpired} />
      ) : (
        <AuthForm title="Log in to predict" onLogin={enter} hint={picked
          ? `You chose ${picked.bucket.replace('-', '–')} runs for over ${picked.over + 1}. Log in before that over starts and it goes in.`
          : 'Guess how many runs the next over brings, and climb the leaderboard.'} />
      )}

      <GuessSplit matchId={matchId} last={last} />

      <section className="panel" aria-labelledby="board">
        <h2 id="board">Leaderboard</h2>
        <div className="filter" role="group" aria-label="Points from">
          {VIEWS.map((v) => <button key={v} type="button" aria-pressed={v === view} onClick={() => setView(v)}>{v}</button>)}
        </div>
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
        ) : board ? <p className="hint">Nobody has guessed in this match yet. Be the first.</p>
          : !failed && <p className="hint" role="status">Loading the leaderboard…</p>}
        {failed && (
          <p className="error" role="alert">The leaderboard didn't load. <button type="button" className="link" onClick={load}>Try again</button></p>
        )}
      </section>
    </>
  );
}
