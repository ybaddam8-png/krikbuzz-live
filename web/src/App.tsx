import { useState } from 'react';
import type { InningsSummary } from '../../src/commentary.js';
import type { LiveBall } from '../../src/matches.js';
import type { Session } from './api.js';
import { Ask } from './Ask.js';
import { BallFeed } from './BallFeed.js';
import { Chat } from './Chat.js';
import { Play } from './Play.js';
import { Scoreboard } from './Scoreboard.js';
import { Scorecard } from './Scorecard.js';
import { useMatch } from './useMatch.js';

const MATCH = 'demo';
const VIEWS = ['Live', 'Play', 'Chat', 'Ask', 'Scorecard'] as const;

export function App() {
  const { balls, info, summary, leaderboard, messages, addMessages, connection, tryAgain } = useMatch(MATCH);
  const [view, setView] = useState<(typeof VIEWS)[number]>('Live');
  const [session, setSession] = useState<Session | null>(() => JSON.parse(localStorage.getItem('session') ?? 'null'));
  const [expired, setExpired] = useState(false);
  const last = balls.at(-1);

  function changeSession(next: Session | null, hasExpired = false) {
    setExpired(hasExpired);
    if (next) localStorage.setItem('session', JSON.stringify(next));
    else localStorage.removeItem('session');
    setSession(next);
  }

  return (
    <>
      <header className="top">
        <div>
          <h1>Krikbuzz Live</h1>
          <p>{info?.title}</p>
        </div>
        {last && (
          <button type="button" onClick={() => (session ? changeSession(null) : setView('Play'))}>{session ? 'Log out' : 'Log in'}</button>
        )}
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
            {expired && <p className="notice" role="status">Your login has run out. Please log in again.</p>}
            {view === 'Live' && summary && <Summary summary={summary} isThisMatch={summary.round === last.round} />}
            {view === 'Live' && <BallFeed balls={balls} />}
            {view === 'Play' && (
              <Play matchId={MATCH} session={session} last={last} oversPerInnings={info.oversPerInnings}
                pushed={leaderboard} isLive={connection === 'live'} onLogin={changeSession} onExpired={() => changeSession(null, true)} />
            )}
            {view === 'Chat' && (
              <Chat matchId={MATCH} session={session} messages={messages} addMessages={addMessages}
                isLive={connection === 'live'} onLogin={changeSession} onExpired={() => changeSession(null, true)} />
            )}
            {view === 'Ask' && <Ask matchId={MATCH} />}
            {view === 'Scorecard' && <Scorecard balls={balls} />}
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

function Summary({ summary, isThisMatch }: { summary: InningsSummary; isThisMatch: boolean }) {
  return (
    <section className="panel" aria-labelledby="summary">
      <h2 id="summary">{summary.battingTeam} innings</h2>
      {!isThisMatch && <p className="hint">From the last match</p>}
      <p>{summary.text}</p>
      <ul className="highlights">{summary.highlights.map((h) => <li key={h}>{h}</li>)}</ul>
    </section>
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
