import { Fragment, useState } from 'react';
import type { LiveBall } from '../../src/matches.js';
import { markOf } from './ballText.js';

const PAGE = 30;

export function BallFeed({ balls, freshSeq }: { balls: LiveBall[]; freshSeq: number }) {
  const [shown, setShown] = useState(PAGE);
  const newestFirst = balls.slice(-shown).reverse();

  return (
    <section aria-label="Ball by ball">
      <ol className="feed">
        {newestFirst.map((b) => {
          const mark = markOf(b);
          return (
            <Fragment key={b.seq}>
              {(b.overComplete || b.inningsComplete) && <OverEnd last={b} balls={balls} />}
              <li className={`ball ${b.wicket ? 'out' : ''} ${b.seq === freshSeq ? 'fresh' : ''}`}>
                <span className="when">{b.over}.{b.ball}</span>
                <span className={`mark ${mark.tone}`}><span aria-hidden>{mark.short}</span><span className="sr">{mark.words}</span></span>
                <p>
                  <span className="who">{b.bowler} to {b.striker}</span>
                  {/* A template line starts with "bowler to batter: ", which is already shown above. */}
                  <span className="said">{b.commentarySource === 'ai' ? b.commentary : b.commentary?.split(': ')[1] ?? mark.words}</span>
                </p>
              </li>
            </Fragment>
          );
        })}
      </ol>
      {shown < balls.length && (
        <button type="button" className="more" onClick={() => setShown(shown + PAGE)}>Show earlier balls</button>
      )}
    </section>
  );
}

function OverEnd({ last, balls }: { last: LiveBall; balls: LiveBall[] }) {
  const runs = balls
    .filter((b) => b.innings === last.innings && b.over === last.over)
    .reduce((total, b) => total + b.totalRuns, 0);
  return (
    <li className="over-end">
      <strong>{last.inningsComplete ? `End of ${last.battingTeam} innings` : `End of over ${last.over + 1}`}</strong>
      <span>{runs} run{runs === 1 ? '' : 's'} in the over</span>
      <span className="after">{last.score.runs}/{last.score.wickets}</span>
      {last.result && <span className="result">{last.result}</span>}
    </li>
  );
}
