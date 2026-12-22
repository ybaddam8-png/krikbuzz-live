import type { CSSProperties } from 'react';
import type { LiveBall } from '../../src/matches.js';
import { buildScorecard, runRate } from '../../src/scoring.js';
import { markOf, onStrike } from './ballText.js';
import type { Connection } from './useMatch.js';

export function Scoreboard({ innings, oversPerInnings, connection, freshSeq, compact }: {
  innings: LiveBall[]; oversPerInnings: number; connection: Connection;
  freshSeq: number; // the ball that has just arrived live, or 0
  compact: boolean; // on a phone, leaves out the players, so the main control of a tab fits on the first screen
}) {
  const last = innings.at(-1)!;
  const { score } = last;
  const card = buildScorecard(innings);
  const thisOver = innings.filter((b) => b.over === last.over);
  const bowler = card.bowling.find((b) => b.name === last.bowler)!;
  const legal = innings.filter((b) => b.legal).length;
  const ballsLeft = oversPerInnings * 6 - legal;
  // Wides and no-balls do not use up a slot.
  const slotsLeft = last.overComplete || last.inningsComplete ? 0 : 6 - thisOver.filter((b) => b.legal).length;
  const columns = Math.min(Math.max(thisOver.length + slotsLeft, 6), 8);
  const isLong = `${score.runs}${score.wickets}`.length > 4;
  const facing = onStrike(last);
  const needed = score.target === null ? null : score.target - score.runs;

  return (
    <section className={`board ${compact ? 'compact' : ''}`} aria-label="Score">
      <p className="team">
        <span>{last.battingTeam}</span>
        <span className={`status ${connection}`}>{connection === 'live' ? 'Live' : connection === 'failed' ? 'Offline' : 'Reconnecting'}</span>
      </p>
      <p className={`total ${isLong ? 'long' : ''}`}>
        <span className="figures">{score.runs}<span className="wickets">/{score.wickets}</span></span>{' '}
        <span className="overs"><b>{score.overs}</b> overs</span>
      </p>
      <p className="rates">
        {needed !== null && !last.inningsComplete && <><strong>Need {needed} from {ballsLeft}</strong>{' '}</>}
        <span>Run rate <b>{score.runRate.toFixed(2)}</b></span>
        {needed !== null && !last.inningsComplete && <>{' '}<span>Required <b>{runRate(needed, ballsLeft).toFixed(2)}</b></span></>}
      </p>

      <ol className="over" style={{ '--columns': columns } as CSSProperties} aria-label={`Over ${last.over + 1} so far`}>
        {thisOver.map((b) => {
          const mark = markOf(b);
          return <li key={b.seq} className={`mark ${mark.tone} ${b.seq === freshSeq ? 'fresh' : ''}`}><span aria-hidden>{mark.short}</span><span className="sr">{mark.words}</span></li>;
        })}
        {Array.from({ length: slotsLeft }, (_, i) => <li key={i} className="mark empty" aria-hidden />)}
      </ol>

      <dl className="players">
        {card.batting.filter((b) => b.name === last.striker || b.name === last.nonStriker).map((b) => (
          <div key={b.name}>
            <dt>{b.name}{b.out && ' (out)'}{b.name === facing && <span className="strike"> on strike</span>}</dt>
            <dd>{b.runs} <small>({b.balls})</small></dd>
          </div>
        ))}
        <div className="bowler"><dt>{bowler.name}</dt><dd>{bowler.wickets}/{bowler.runs} <small>({bowler.overs})</small></dd></div>
      </dl>
    </section>
  );
}
