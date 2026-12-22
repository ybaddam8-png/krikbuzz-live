import type { LiveBall } from '../../src/matches.js';
import { buildScorecard, runRate } from '../../src/scoring.js';
import { markOf } from './ballText.js';
import type { Connection } from './useMatch.js';

export function Scoreboard({ innings, oversPerInnings, connection }: {
  innings: LiveBall[]; oversPerInnings: number; connection: Connection;
}) {
  const last = innings.at(-1)!;
  const { score } = last;
  const card = buildScorecard(innings);
  const thisOver = innings.filter((b) => b.over === last.over);
  const bowler = card.bowling.find((b) => b.name === last.bowler)!;
  const legal = innings.filter((b) => b.legal).length;
  const ballsLeft = oversPerInnings * 6 - legal;
  const needed = score.target === null ? null : score.target - score.runs;

  return (
    <section className="board" aria-label="Score">
      <p className="team">
        {last.battingTeam}
        <span className={`status ${connection}`}>{connection === 'live' ? 'Live' : 'Reconnecting'}</span>
      </p>
      <p className="total">
        {score.runs}<span className="slash">/</span>{score.wickets}{' '}
        <span className="overs">{score.overs} overs</span>
      </p>
      <p className="rates">
        Run rate {score.runRate.toFixed(2)}
        {needed !== null && !last.inningsComplete && (
          <> · Need {needed} from {ballsLeft} · Required {runRate(needed, ballsLeft).toFixed(2)}</>
        )}
      </p>

      <ol className="over" aria-label={`Over ${last.over + 1} so far`}>
        {thisOver.map((b) => {
          const mark = markOf(b);
          return <li key={b.seq} className={`mark ${mark.tone}`}><span aria-hidden>{mark.short}</span><span className="sr">{mark.words}</span></li>;
        })}
      </ol>

      <dl className="players">
        {[last.striker, last.nonStriker].map((name) => {
          const b = card.batting.find((x) => x.name === name)!;
          return <div key={name}><dt>{name}{b.out && ' (out)'}</dt><dd>{b.runs} <small>({b.balls})</small></dd></div>;
        })}
        <div className="bowler"><dt>{bowler.name}</dt><dd>{bowler.wickets}/{bowler.runs} <small>({bowler.overs})</small></dd></div>
      </dl>
    </section>
  );
}
