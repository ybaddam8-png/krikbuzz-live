import type { CSSProperties } from 'react';
import { chaseChance, percent } from '../../src/chance.js';
import type { LiveBall } from '../../src/matches.js';
import { buildScorecard, runRate } from '../../src/scoring.js';
import { TEAMS } from '../../src/teams.js';
import { Badge } from './Badge.js';
import { markOf, onStrike } from './ballText.js';
import { standNow } from './feed.js';
import type { Connection } from './useMatch.js';

export function Scoreboard({ innings, oversPerInnings, connection, freshSeq, compact, rewound }: {
  innings: LiveBall[]; oversPerInnings: number; connection: Connection;
  freshSeq: number; // the ball that has just arrived live, or 0
  compact: boolean; // on a phone, leaves out the players, so the main control of a tab fits on the first screen
  rewound: boolean;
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
  // In the first innings, where the total is heading if the run rate holds. Too early to say in over one.
  const projected = score.target === null && legal >= 6 && !last.inningsComplete ? Math.round(score.runs + (score.runs / legal) * ballsLeft) : null;

  const tone = markOf(last).tone;
  const stand = standNow(innings);

  return (
    <section className={`board ${compact ? 'compact' : ''}`} aria-label="Score">
      <p className="team">
        <span className="name"><Badge team={last.battingTeam} />{last.battingTeam}</span>
        <span className={`status ${rewound ? 'rewound' : connection}`}>{rewound ? 'Rewound' : connection === 'live' ? 'Live' : connection === 'polling' ? 'Delayed' : connection === 'failed' ? 'Offline' : 'Reconnecting'}</span>
      </p>
      <p className={`total ${isLong ? 'long' : ''}`}>
        <span className="figures">{score.runs}<span className="wickets">/{score.wickets}</span></span>{' '}
        <span className="overs"><b>{score.overs}</b> overs</span>
      </p>
      <p className="rates">
        {needed !== null && !last.inningsComplete && <><strong>Need {needed} from {ballsLeft}</strong>{' '}</>}
        <span>Run rate <b>{score.runRate.toFixed(2)}</b></span>
        {needed !== null && !last.inningsComplete && <>{' '}<span>Required <b>{runRate(needed, ballsLeft).toFixed(2)}</b></span></>}
        {projected !== null && <>{' '}<span>Projected <b>{projected}</b></span></>}
      </p>
      {/* A big ball that has just arrived live. Hidden from screen readers, which hear about it from the page. */}
      {last.seq === freshSeq && tone !== 'plain' && (
        <p key={last.seq} className={`flash ${tone}`} aria-hidden><b>{tone.toUpperCase()}</b> {last.wicket?.batter ?? last.striker}</p>
      )}

      {/* On a phone this is a plain dark strip under the picture, so small text is easy to read */}
      <div className="under">
      {needed !== null && !last.inningsComplete && (
        <>
          <ChaseBar runs={score.runs} target={score.target!} used={legal} total={oversPerInnings * 6} />
          <WinChance chasing={last.battingTeam} {...chaseChance(needed, ballsLeft, 10 - score.wickets)} />
        </>
      )}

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
      <p className="stand">
        <span>Partnership <b>{stand.runs}</b> ({stand.balls})</span>
        {stand.lastOut && <span className="last-out">Last wicket <b>{stand.lastOut.name} {stand.lastOut.runs}</b> ({stand.lastOut.balls})</span>}
      </p>
      </div>
    </section>
  );
}

/** How far the chase has come: the fill is runs made, and the white line is the share of balls used. */
function ChaseBar({ runs, target, used, total }: { runs: number; target: number; used: number; total: number }) {
  return (
    <p className="chase">
      <span className="track" aria-hidden>
        <i style={{ width: `${(runs * 100) / target}%` }} />
        <b style={{ left: `${(used * 100) / total}%` }} />
      </span>
      Chase: {runs} of {target} runs, with {used} of {total} balls used
    </p>
  );
}

/** Worked out from the same odds the simulator bowls with. See src/chance.ts. */
function WinChance({ chasing, win, tie }: { chasing: string; win: number; tie: number }) {
  const side = (isChasing: boolean) => TEAMS.find((t) => (t.name === chasing) === isChasing)!;
  const ours = Math.round(win * 100);
  const theirs = Math.round((1 - win - tie) * 100);
  const level = 100 - ours - theirs; // shown, so a tie is never left out
  return (
    <p className="chance">
      <span>Win chance</span> <b><Badge team={side(true).name} />{side(true).short} {percent(win)}</b>
      <meter min={0} max={100} value={ours} aria-hidden />
      <b><Badge team={side(false).name} />{side(false).short} {percent(1 - win - tie)}</b>
      {level > 0 && <span>Tie {level}%</span>}
    </p>
  );
}
