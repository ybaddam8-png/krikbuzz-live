import { useLayoutEffect, useRef, useState } from 'react';
import type { InningsSummary } from '../../src/commentary.js';
import type { LiveBall } from '../../src/matches.js';
import type { Session } from './api.js';
import { Ask } from './Ask.js';
import { BallFeed } from './BallFeed.js';
import { Chat } from './Chat.js';
import { Play } from './Play.js';
import { Rewind, pointOf } from './Rewind.js';
import { Scoreboard } from './Scoreboard.js';
import { Scorecard } from './Scorecard.js';
import { ThemeButton } from './ThemeButton.js';
import { asOf, awayNews, type Away } from './feed.js';
import { useMatch } from './useMatch.js';
import { useReadAloud } from './useReadAloud.js';
import { useWicketAlerts } from './useWicketAlerts.js';

const MATCH = 'demo';
const VIEWS = ['Live', 'Play', 'Chat', 'Ask', 'Scorecard'] as const;

export function App() {
  const { balls, info, summary, away, dismissAway, leaderboard, messages, addMessages, connection, tryAgain } = useMatch(MATCH);
  const [view, setView] = useState<(typeof VIEWS)[number]>('Live');
  const [session, setSession] = useState<Session | null>(() => JSON.parse(localStorage.getItem('session') ?? 'null'));
  const [expired, setExpired] = useState(false);
  const last = balls.at(-1);
  const [at, setAt] = useState<number | null>(null); // the ball the fan has rewound to
  // Guessing and chat are about now, so only these three go back in time.
  const past = view === 'Play' || view === 'Chat' ? balls : asOf(balls, at);
  const rewound = past.length < balls.length;
  const shown = past.at(-1);
  const freshSeq = useFreshSeq(last?.seq ?? 0, connection === 'live', view);
  const aloud = useReadAloud(rewound ? undefined : last, freshSeq);
  const alerts = useWicketAlerts();
  const content = useRef<HTMLElement>(null);

  // A fan who opens a tab from far down the page starts at the top of that tab.
  useLayoutEffect(() => {
    if (!content.current) return;
    const tabs = content.current.previousElementSibling as HTMLElement;
    const top = content.current.offsetTop - tabs.offsetHeight;
    if (window.scrollY > top) window.scrollTo(0, top);
  }, [view]);

  const compact = view === 'Play' || view === 'Chat' || view === 'Ask';
  const isOffline = compact && connection === 'failed'; // these three need the server

  function changeSession(next: Session | null, hasExpired = false) {
    setExpired(hasExpired);
    if (next) localStorage.setItem('session', JSON.stringify(next));
    else localStorage.removeItem('session');
    setSession(next);
  }

  return (
    <>
      <div className="ground">
        <header className="top">
          <div>
            <h1>Krikbuzz Live</h1>
            <p>{info?.title}</p>
          </div>
          <ThemeButton />
          {last && (
            <button type="button" onClick={() => (session ? changeSession(null) : setView('Play'))}>{session ? 'Log out' : 'Log in'}</button>
          )}
        </header>

        {shown && info ? (
          <Scoreboard innings={past.filter((b) => b.innings === shown.innings)} oversPerInnings={info.oversPerInnings}
            connection={connection} freshSeq={freshSeq} compact={compact} rewound={rewound} />
        ) : connection === 'failed' ? (
          <main className="state" role="alert">
            <h2>We can't reach the match</h2>
            <p>Check your internet connection. We'll keep trying in the background.</p>
            <button type="button" onClick={tryAgain}>Try again</button>
          </main>
        ) : info && connection !== 'reconnecting' ? (
          <main className="state" role="status">
            <EmptyOver />
            <h2>No balls yet</h2>
            <p>The match is about to start. The first ball will appear here.</p>
          </main>
        ) : (
          <main className="state loading" role="status" aria-busy="true">
            <div className="skeleton team-line" /><div className="skeleton score-line" /><div className="skeleton rate-line" />
            <EmptyOver />
            <div className="skeleton" /><div className="skeleton" /><div className="skeleton" />
            <p>Loading the match…</p>
          </main>
        )}
      </div>

      {last && info && (
        <>
          <nav aria-label="Match views">
            {VIEWS.map((name) => (
              <button key={name} type="button" aria-current={view === name ? 'page' : undefined} onClick={() => setView(name)}>{name}</button>
            ))}
          </nav>
          <main ref={content}>
            {connection === 'failed' && (
              <p className="notice" role="status">You're offline. This is the score from {savedTime(last.at)}. It will update when you're back.</p>
            )}
            {connection === 'reconnecting' && (
              <p className="notice" role="status">Connection lost. Reconnecting, and we'll fill in every ball you miss.</p>
            )}
            {expired && <p className="notice" role="status">Your login has run out. Please log in again.</p>}
            {/* Above the notice, so the buttons do not move under a finger when it appears. */}
            {view === 'Live' && <Rewind balls={balls} index={past.length - 1} onGo={setAt} />}
            {rewound && (
              <div className="notice rewound">
                <p>The match as it stood at {pointOf(shown!)}. {balls.length - past.length} newer ball{balls.length - past.length === 1 ? '' : 's'}.</p>
                <button type="button" onClick={() => setAt(null)}>Back to live</button>
              </div>
            )}
            {view === 'Live' && !rewound && away && <WhileAway balls={balls} away={away} onClose={dismissAway} />}
            {view === 'Live' && !rewound && (summary
              ? <Summary summary={summary} last={last} />
              : <p className="no-summary">A summary appears here when the innings ends.</p>)}
            {view === 'Live' && <BallFeed balls={past} freshSeq={freshSeq} aloud={aloud} alerts={alerts} />}
            {isOffline && <p className="panel">This needs a connection. The scorecard still works offline.</p>}
            {view === 'Play' && !isOffline && (
              <Play matchId={MATCH} session={session} balls={balls} last={last} oversPerInnings={info.oversPerInnings}
                pushed={leaderboard} isLive={connection === 'live'} onLogin={changeSession} onExpired={() => changeSession(null, true)} />
            )}
            {view === 'Chat' && !isOffline && (
              <Chat matchId={MATCH} session={session} messages={messages} addMessages={addMessages}
                isLive={connection === 'live'} onLogin={changeSession} onExpired={() => changeSession(null, true)} />
            )}
            {view === 'Ask' && !isOffline && <Ask matchId={MATCH} balls={balls} at={rewound ? shown! : null} />}
            {view === 'Scorecard' && <Scorecard balls={past} />}
          </main>
          <Announcer balls={balls} last={last} />
        </>
      )}
    </>
  );
}

const savedTime = (at: number) => new Date(at).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });

/** Six empty slots, the shape of an over that has not started. */
const EmptyOver = () => (
  <div className="over" aria-hidden>{Array.from({ length: 6 }, (_, i) => <span key={i} className="mark empty" />)}</div>
);

/** The seq of a ball that has just arrived live, or 0. A first load, a replay or a change of tab gives 0, so only live balls animate. */
function useFreshSeq(seq: number, isLive: boolean, view: string): number {
  const [seen, setSeen] = useState({ seq, isLive, view, fresh: 0 });
  if (seen.seq !== seq || seen.isLive !== isLive || seen.view !== view) {
    const arrivedLive = seen.isLive && isLive && seen.view === view && seq === seen.seq + 1;
    setSeen({ seq, isLive, view, fresh: arrivedLive ? seq : 0 });
  }
  return seen.fresh;
}

function WhileAway({ balls, away, onClose }: { balls: LiveBall[]; away: Away; onClose: () => void }) {
  const news = awayNews(balls, away);
  if (!news) return null;
  function close() {
    onClose();
    document.querySelector<HTMLButtonElement>('nav [aria-current]')?.focus(); // the button is about to go
  }
  return (
    <section className="panel away" role="status">
      <h2>While you were away</h2>
      <p className="hint">You missed {news.balls} balls.{news.newMatch && ' A new match has started.'}</p>
      <ul className="highlights">
        {news.innings.map((i) => (
          <li key={i.team}>{i.team}: {i.runs} run{i.runs === 1 ? '' : 's'}, {i.out.length ? `${i.out.length} out (${i.out.join(', ')})` : 'no wickets'}</li>
        ))}
      </ul>
      <button type="button" className="more" onClick={close}>Got it</button>
    </section>
  );
}

/** In full when the innings ends, then one short line once play has moved on. */
function Summary({ summary, last }: { summary: InningsSummary; last: LiveBall }) {
  const isThisMatch = summary.round === last.round;
  const movedOn = !isThisMatch || summary.innings !== last.innings;
  return (
    <section className={`panel summary ${movedOn ? 'short' : ''}`} aria-label={`${summary.battingTeam} innings`}>
      {!movedOn && <h2>{summary.battingTeam} innings</h2>}
      <p>{!isThisMatch && 'Last match: '}{summary.text}</p>
      <details>
        <summary>{summary.highlights.length} highlights</summary>
        <ul className="highlights">{summary.highlights.map((h) => <li key={h}>{h}</li>)}</ul>
      </details>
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
