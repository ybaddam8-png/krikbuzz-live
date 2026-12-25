import { Fragment, useMemo, useState } from 'react';
import type { LiveBall } from '../../src/matches.js';
import { milestones } from '../../src/situation.js';
import { isShown, markOf, type Filter } from './ballText.js';
import { atOverEnd } from './feed.js';

// Line icons to match the tabs
const SPEAKER = 'M3 9v6h4l5 5V4L7 9H3Zm7 .8v4.4L7.8 13H5v-2h2.800L10 9.800ZM14 8v2a2.200 2.200 0 0 1 0 4v2a4.200 4.200 0 0 0 0-8Zm0-4v2a6 6 0 0 1 0 12v2a8 8 0 0 0 0-16Z';
const BELL = 'M12 22a2.500 2.500 0 0 0 2.400-2H9.600a2.500 2.500 0 0 0 2.400 2Zm7-6v-5a7 7 0 0 0-5.500-6.800V3a1.500 1.500 0 0 0-3 0v1.200A7 7 0 0 0 5 11v5l-2 2v1h18v-1l-2-2Zm-2 1H7v-6a5 5 0 0 1 10 0v6Z';

const Icon = ({ d }: { d: string }) => <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" fillRule="evenodd" aria-hidden><path d={d} /></svg>;

export function BallFeed({ balls, page, freshSeq, aloud, alerts }: {
  balls: LiveBall[]; page: number; // how many balls to show at first, and to add each time
  freshSeq: number; aloud: { on: boolean; toggle: () => void } | null;
  alerts: { on: boolean; problem: string; toggle: () => void } | null;
}) {
  const [shown, setShown] = useState(page);
  const [filter, setFilter] = useState<Filter>('All');
  const picked = balls.filter((b) => isShown(b, filter));
  const reached = useMemo(() => milestones(balls), [balls]);
  const newestFirst = picked.slice(-shown).reverse();

  return (
    <section aria-label="Ball by ball">
      <div className="feed-bar">
        <div className="filter" role="group" aria-label="Show">
          {(['All', 'Wickets', 'Boundaries'] as const).map((f) => (
            <button key={f} type="button" aria-pressed={f === filter} onClick={() => { setFilter(f); setShown(page); }}>{f}</button>
          ))}
        </div>
        <div className="filter">
          {aloud && <button type="button" aria-pressed={aloud.on} title="Listen to each ball" onClick={aloud.toggle}><Icon d={SPEAKER} /><span className="label">Listen</span></button>}
          {alerts && <button type="button" aria-pressed={alerts.on} title="Wicket alerts" onClick={alerts.toggle}><Icon d={BELL} /><span className="label">Wicket alerts</span></button>}
        </div>
      </div>
      {alerts?.problem && <p className="notice" role="alert">{alerts.problem}</p>}
      {picked.length === 0 && <p className="hint">No {filter.toLowerCase()} in this match yet.</p>}
      <ol className="feed">
        {newestFirst.map((b) => {
          const mark = markOf(b);
          return (
            <Fragment key={b.seq}>
              {filter === 'All' && (b.overComplete || b.inningsComplete) && <OverEnd last={b} balls={balls} />}
              <li className={`ball ${b.wicket ? 'out' : ''} ${b.seq === freshSeq ? 'fresh' : ''}`}>
                <span className="when">{b.over}.{b.ball}</span>
                <span className={`mark ${mark.tone}`}><span aria-hidden>{mark.short}</span><span className="sr">{mark.words}</span></span>
                <p>
                  <span className="who">{b.bowler} to {b.striker}</span>
                  {b.commentarySource === 'ai' && <small className="by-ai" title="The AI chose part of the wording, and code checked the line against the ball">AI</small>}
                  {/* Balls stored before 25 December may start with "bowler to batter: ", which is already shown above. */}
                  <span className="said">{b.commentarySource === 'ai' ? b.commentary : b.commentary.split(': ').at(-1)} {(b.wicket || !reached.has(b.seq)) && b.situation}</span>
                  {reached.has(b.seq) && <strong className="reached">{reached.get(b.seq)}</strong>}
                </p>
              </li>
            </Fragment>
          );
        })}
      </ol>
      {shown < picked.length && (
        <button type="button" className="more" onClick={() => setShown(shown + page)}>Show earlier balls</button>
      )}
      {picked.length > 0 && <p className="hint about-ai">In lines marked AI, the AI chose part of the wording, and code checked the line against the ball.</p>}
    </section>
  );
}

function OverEnd({ last, balls }: { last: LiveBall; balls: LiveBall[] }) {
  const { runs, batters, bowler } = atOverEnd(balls, last);
  return (
    <li className="over-end">
      <strong>{last.inningsComplete ? `End of ${last.battingTeam} innings` : `End of over ${last.over + 1}`}</strong>
      <span>{runs} run{runs === 1 ? '' : 's'} in the over</span>
      <span className="after">{last.score.runs}/{last.score.wickets}</span>
      <p>
        {batters.map((b) => <span key={b.name}>{b.name} <b>{b.runs}</b> ({b.balls})</span>)}
        <span>{bowler.name} <b>{bowler.wickets}/{bowler.runs}</b> ({bowler.overs})</span>
      </p>
      {last.result && <span className="result">{last.result}</span>}
    </li>
  );
}
