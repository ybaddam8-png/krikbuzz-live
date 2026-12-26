import { useEffect, useLayoutEffect, useState } from 'react';
import type { InningsSummary } from '../../src/commentary.js';
import type { LiveBall } from '../../src/matches.js';
import type { Session } from './api.js';
import { Ask } from './Ask.js';
import { BallFeed } from './BallFeed.js';
import { Chat } from './Chat.js';
import { Guard } from './Guard.js';
import { GuessTeaser } from './GuessTeaser.js';
import { Play } from './Play.js';
import { Predict } from './Predict.js';
import { ReconnectTest } from './ReconnectTest.js';
import { Rewind, pointOf } from './Rewind.js';
import { Scoreboard } from './Scoreboard.js';
import { Scorecard } from './Scorecard.js';
import { SlimScore } from './SlimScore.js';
import { ThemeButton } from './ThemeButton.js';
import { asOf, type Away, awayNews, type Guess, lastMatchLine, tabTitle } from './feed.js';
import { recall, remember } from './storage.js';
import { useMatch } from './useMatch.js';
import { useReadAloud } from './useReadAloud.js';
import { useView, VIEWS, type View } from './useView.js';
import { useWicketAlerts } from './useWicketAlerts.js';
import { useWide } from './useWide.js';

const MATCH = 'demo';

const ICONS: Record<View, string> = {
  Live: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6ZM6.3 4.9 4.9 3.5a12 12 0 0 0 0 17l1.4-1.4a10 10 0 0 1 0-14.2Zm11.4 0a10 10 0 0 1 0 14.2l1.4 1.4a12 12 0 0 0 0-17l-1.4 1.4Z',
  Play: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm0 2a8 8 0 1 1 0 16 8 8 0 0 1 0-16Zm0 3a5 5 0 1 0 0 10 5 5 0 0 0 0-10Zm0 3a2 2 0 1 1 0 4 2 2 0 0 1 0-4Z',
  Chat: 'M4 3h16a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H9l-5 4v-4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm0 2v11h2v2l2.3-2H20V5H4Z',
  Ask: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm0 2a8 8 0 1 1 0 16 8 8 0 0 1 0-16Zm-1 11h2v2h-2v-2Zm1-8a4 4 0 0 0-4 4h2a2 2 0 1 1 3 1.7c-1.3.8-2 1.3-2 2.3h2c0-.5.4-.8 1-1.2A4 4 0 0 0 12 7Z',
  Scorecard: 'M4 3h16v18H4V3Zm2 2v3h12V5H6Zm0 5v3h5v-3H6Zm7 0v3h5v-3h-5Zm-7 5v4h5v-4H6Zm7 0v4h5v-4h-5Z',
};

export function App() {
  const { balls, info, summary, lastResult, away, dismissAway, drill, testReconnect, leaderboard, messages, addMessages, connection, tryAgain } = useMatch(MATCH);
  const wide = useWide();
  const [session, setSession] = useState<Session | null>(() => JSON.parse(recall('session') ?? 'null'));
  const [expired, setExpired] = useState(false);
  const [picked, setPicked] = useState<Guess | null>(null); // a range tapped before the login
  // On a laptop the chat sits beside the balls, so it has no tab of its own.
  const tabs = VIEWS.filter((v) => !(wide && v === 'Chat'));
  const [current, setView] = useView(tabs);
  const last = balls.at(-1);
  const [at, setAt] = useState<number | null>(null); // the ball the fan has rewound to
  // Guessing and chat are about now, so only the other views go back in time.
  const past = current === 'Play' || current === 'Chat' ? balls : asOf(balls, at);
  const rewound = past.length < balls.length;
  const shown = past.at(-1);
  const isLive = connection === 'live' || connection === 'polling'; // balls are arriving, one way or the other
  const freshSeq = useFreshSeq(last?.seq ?? 0, isLive, current);
  const aloud = useReadAloud(rewound ? null : balls, freshSeq);
  const alerts = useWicketAlerts();

  useEffect(() => { document.title = tabTitle(last, isLive); }, [last, isLive]);

  // A new tab starts at the top, and a fan who leaves Play without logging in has changed their mind.
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
    if (current !== 'Play') setPicked(null);
  }, [current]);

  const isOffline = connection === 'failed';

  function changeSession(next: Session | null, hasExpired = false) {
    setExpired(hasExpired);
    setPicked(null);
    remember('session', next && JSON.stringify(next));
    setSession(next);
  }
  const expire = () => changeSession(null, true);

  const header = (
    <header className="top">
      <div className="brand">
        <svg viewBox="0 0 32 32" width="34" height="34" aria-hidden><circle cx="16" cy="16" r="15" fill="#c1122f" /><path d="M13 2c5 9 5 19 0 28M19 2c5 9 5 19 0 28" fill="none" stroke="#fff" strokeWidth="1.6" strokeDasharray="2.4 1.6" /></svg>
        <h1>Krikbuzz Live</h1>
      </div>
      {last && info && (
        <nav aria-label="Match views">
          {tabs.map((name) => (
            <button key={name} type="button" aria-current={current === name ? 'page' : undefined} onClick={() => setView(name)}>
              <svg viewBox="0 0 24 24" width="21" height="21" fill="currentColor" fillRule="evenodd" aria-hidden><path d={ICONS[name]} /></svg>
              {name}
            </button>
          ))}
        </nav>
      )}
      <ThemeButton />
      {last && (
        <button type="button" className="login" onClick={() => (session ? changeSession(null) : setView('Play'))}>{session ? 'Log out' : 'Log in'}</button>
      )}
    </header>
  );

  if (!last || !info || !shown) {
    return (
      <div className="shell" data-wide={wide}>
        {header}
        <div className="ground">
          {connection === 'failed' ? (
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
      </div>
    );
  }

  const newer = balls.length - past.length;
  // No card while rewound. On a phone the card is under the balls, so this line says who won for the first two overs.
  const isNewMatch = last.innings === 1 && last.over < 2;
  const previous = wide ? lastMatchLine(lastResult, last, rewound ? null : summary) : isNewMatch && lastMatchLine(lastResult, last, null);
  const rewoundNotice = rewound && (
    <div className="notice rewound">
      <p>The match as it stood at {pointOf(shown)}. {newer} newer ball{newer === 1 ? '' : 's'}.</p>
      <button type="button" onClick={() => setAt(null)}>Back to live</button>
    </div>
  );
  const needServer = <p className="panel">This needs a connection. The scorecard still works offline.</p>;
  const chat = (
    <Chat matchId={MATCH} session={session} messages={messages} addMessages={addMessages}
      isLive={isLive} onLogin={changeSession} onExpired={expire} />
  );
  const rewind = <Rewind balls={balls} index={past.length - 1} onGo={setAt} />;
  const reconnect = !rewound && !isOffline && connection !== 'polling' && <ReconnectTest drill={drill} onStart={testReconnect} />;
  const missed = !rewound && away && <WhileAway balls={balls} away={away} onClose={dismissAway} />;
  const innings = !rewound && (summary
    ? <Summary summary={summary} last={last} />
    : <p className="no-summary">A summary appears here when the innings ends.</p>);
  const isNews = !!summary && !movedOn(summary, last); // the innings has just ended
  const live = wide ? (
    <>
      {rewind}
      {/* Under the slider, so its buttons do not move under a finger when the notice appears. */}
      {rewoundNotice}
      {missed}
      {reconnect}
      {innings}
      <BallFeed balls={past} page={30} freshSeq={freshSeq} aloud={aloud} alerts={alerts} />
    </>
  ) : (
    // On a phone the balls come straight after the score. The two tools share one line until they are opened.
    <>
      <details className="tools">
        <summary>Rewind or test reconnect</summary>
        {rewind}
        {reconnect}
      </details>
      {rewoundNotice}
      {missed}
      {isNews && innings}
      <BallFeed balls={past} page={12} freshSeq={freshSeq} aloud={aloud} alerts={alerts} />
      {!isNews && innings}
    </>
  );

  return (
    <div className="shell" data-wide={wide}>
      {header}
      <div className="ground" role="region" aria-label="Match">
        <p className="fixture">{info.title}</p>
        <Scoreboard innings={past.filter((b) => b.innings === shown.innings)} oversPerInnings={info.oversPerInnings}
          connection={connection} freshSeq={freshSeq} compact={!wide && current !== 'Live'} rewound={rewound} />
      </div>
      {!wide && <SlimScore balls={past} />}

      <main>
        {isOffline && <p className="notice" role="status">You're offline. This is the score from {savedTime(last.at)}. It will update when you're back.</p>}
        {connection === 'reconnecting' && <p className="notice" role="status">Connection lost. Reconnecting, and we'll fill in every ball you miss.</p>}
        {connection === 'polling' && <p className="notice" role="status">This network blocks the live connection, so the score is checked every few seconds instead.</p>}
        {expired && <p className="notice" role="status">Your login has run out. Please log in again.</p>}
        {current === 'Live' && previous && <p className="previous">Last match: {previous}</p>}
        {current !== 'Live' && rewoundNotice}
        {wide && current === 'Live' ? (
          <div className="columns">
            <div className="stack"><Guard>{live}</Guard></div>
            <div className="side">
              {isOffline ? needServer : (
                <Guard>
                  {session ? (
                    <Predict key={session.user.id} beside matchId={MATCH} session={session} balls={balls} last={last}
                      oversPerInnings={info.oversPerInnings} scoredAt={leaderboard} onGuess={() => {}} onExpired={expire} />
                  ) : <GuessTeaser last={last} oversPerInnings={info.oversPerInnings} onPick={(guess) => { setPicked(guess); setView('Play'); }} />}
                  <div className="talk">{chat}</div>
                </Guard>
              )}
            </div>
          </div>
        ) : (
          <div className={`stack only-${current.toLowerCase()}`}>
            <Guard key={current}>
              {current === 'Live' && live}
              {current === 'Scorecard' && <Scorecard balls={past} />}
              {isOffline && (current === 'Play' || current === 'Chat' || current === 'Ask') && needServer}
              {!isOffline && current === 'Play' && (
                <Play matchId={MATCH} session={session} balls={balls} last={last} oversPerInnings={info.oversPerInnings}
                  pushed={leaderboard} picked={picked} isLive={isLive} onLogin={changeSession} onExpired={expire} />
              )}
              {!isOffline && current === 'Chat' && chat}
              {!isOffline && current === 'Ask' && <Ask matchId={MATCH} balls={balls} at={rewound ? shown : null} />}
            </Guard>
          </div>
        )}
      </main>
      <Announcer balls={balls} last={last} />
    </div>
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

const movedOn = (summary: InningsSummary, last: LiveBall) => summary.round !== last.round || summary.innings !== last.innings;

/** In full when the innings ends, then one short line once play has moved on. */
function Summary({ summary, last }: { summary: InningsSummary; last: LiveBall }) {
  const isThisMatch = summary.round === last.round;
  const isOld = movedOn(summary, last);
  return (
    <section className={`panel summary ${isOld ? 'short' : ''}`} aria-label={`${summary.battingTeam} innings`}>
      {!isOld && <h2>{summary.battingTeam} innings</h2>}
      <p>
        {!isThisMatch && 'Last match: '}{summary.text}
        {summary.source === 'ai' && <small className="by-ai" title="The AI wrote the last sentence, and code the rest">AI</small>}
      </p>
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
