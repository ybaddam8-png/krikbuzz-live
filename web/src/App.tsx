import { useState } from 'react';
import type { LiveBall } from '../../src/matches.js';
import { BallFeed } from './BallFeed.js';
import { Scoreboard } from './Scoreboard.js';
import { Scorecard } from './Scorecard.js';
import { useMatch } from './useMatch.js';

const VIEWS = ['Live', 'Scorecard'] as const;

export function App() {
  const { balls, lastResult, info, connection, tryAgain } = useMatch('demo');
  const [view, setView] = useState<(typeof VIEWS)[number]>('Live');
  const last = balls.at(-1);

  return (
    <>
      <header className="top">
        <h1>Krikbuzz Live</h1>
        <p>{info?.title}</p>
      </header>

      {last && info ? (
        <>
          <Scoreboard innings={balls.filter((b) => b.innings === last.innings)} oversPerInnings={info.oversPerInnings} connection={connection} />
          <nav aria-label="Match views">
            {VIEWS.map((name) => (
              <button key={name} type="button" aria-current={view === name ? 'page' : undefined} onClick={() => setView(name)}>{name}</button>
            ))}
          </nav>
          <main>
            {connection !== 'live' && (
              <p className="notice" role="status">Connection lost. Reconnecting, and we'll fill in every ball you miss.</p>
            )}
            {view === 'Live' && lastResult && <p className="last-result">Last match: {lastResult}</p>}
            {view === 'Live' ? <BallFeed balls={balls} /> : <Scorecard balls={balls} />}
          </main>
          <Announcer balls={balls} last={last} />
        </>
      ) : connection === 'failed' ? (
        <main className="state" role="alert">
          <h2>We can't reach the match</h2>
          <p>Check your internet connection. We'll keep trying in the background.</p>
          <button type="button" onClick={tryAgain}>Try again</button>
        </main>
      ) : info && connection !== 'reconnecting' ? (
        <main className="state" role="status">
          <h2>No balls yet</h2>
          <p>The match is about to start. The first ball will appear here.</p>
        </main>
      ) : (
        <main className="state" role="status" aria-busy="true">
          <div className="skeleton tall" /><div className="skeleton" /><div className="skeleton" /><div className="skeleton" />
          <p>Loading the match…</p>
        </main>
      )}
    </>
  );
}

/** Tells screen readers about wickets and the score after each over. Every ball would be too much. */
function Announcer({ balls, last }: { balls: LiveBall[]; last: LiveBall }) {
  const news = balls.findLast((b) => b.wicket || b.overComplete || b.inningsComplete);
  const recent = news && last.seq - news.seq < 6 ? news : null;
  return (
    <p className="sr" aria-live="polite">
      {recent && `${recent.wicket ? `Wicket. ${recent.wicket.batter} is out. ` : ''}${recent.battingTeam} ${recent.score.runs} for ${recent.score.wickets} after ${recent.score.overs} overs.${recent.result ? ` ${recent.result}.` : ''}`}
    </p>
  );
}
