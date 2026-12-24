import { useState } from 'react';
import type { LiveBall } from '../../src/matches.js';
import { buildScorecard, maidenOvers, oversOf, runRate } from '../../src/scoring.js';
import { TEAMS } from '../../src/teams.js';
import { Badge } from './Badge.js';
import { howOut, markOf } from './ballText.js';
import { Graphs } from './Graphs.js';

const VIEWS = ['Card', 'Overs', 'Graphs'] as const;

export function Scorecard({ balls }: { balls: LiveBall[] }) {
  const [view, setView] = useState<(typeof VIEWS)[number]>('Card');
  const innings = [1, 2].map((n) => balls.filter((b) => b.innings === n)).filter((own) => own.length > 0);
  const latestFirst = innings.toReversed();
  return (
    <>
      <div className="filter" role="group" aria-label="Scorecard view">
        {VIEWS.map((v) => <button key={v} type="button" aria-pressed={v === view} onClick={() => setView(v)}>{v}</button>)}
      </div>
      {view === 'Card' && latestFirst.map((own) => <Card key={own[0]!.innings} balls={own} />)}
      {view === 'Overs' && latestFirst.map((own) => <Overs key={own[0]!.innings} balls={own} />)}
      {view === 'Graphs' && <Graphs innings={innings} />}
    </>
  );
}

function Heading({ balls }: { balls: LiveBall[] }) {
  const { battingTeam, score } = balls.at(-1)!;
  return <h2><Badge team={battingTeam} />{battingTeam} <span>{score.runs}/{score.wickets} ({score.overs})</span></h2>;
}

function Card({ balls }: { balls: LiveBall[] }) {
  const card = buildScorecard(balls);
  const maidens = maidenOvers(balls);
  const team = TEAMS.find((t) => t.name === balls[0]!.battingTeam);
  const yetToBat = team?.players.filter((p) => !card.batting.some((b) => b.name === p)) ?? [];
  const { wide, noball, bye, legbye } = card.byType;
  return (
    <section className="card">
      <Heading balls={balls} />
      <table className="batting">
        <thead><tr><th scope="col">Batter</th><th scope="col">Runs</th><th scope="col">Balls</th><th scope="col">4s</th><th scope="col">6s</th><th scope="col"><abbr title="Strike rate">SR</abbr></th></tr></thead>
        <tbody>
          {card.batting.map((b) => (
            <tr key={b.name}>
              <th scope="row">{b.name}<small>{howOut(b)}</small></th>
              <td><b>{b.runs}</b></td><td>{b.balls}</td><td>{b.fours}</td><td>{b.sixes}</td>
              <td>{b.balls ? Math.round((b.runs * 100) / b.balls) : '–'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="extras">Extras {card.extras} (wides {wide}, no-balls {noball}, byes {bye}, leg-byes {legbye})</p>
      <table>
        <thead><tr><th scope="col">Bowler</th><th scope="col">Overs</th><th scope="col"><abbr title="Maiden overs">M</abbr></th><th scope="col">Runs</th><th scope="col">Wkts</th><th scope="col">Econ</th></tr></thead>
        <tbody>
          {card.bowling.map((b) => (
            <tr key={b.name}>
              <th scope="row">{b.name}</th>
              <td>{b.overs}</td><td>{maidens.filter((o) => o[0]!.bowler === b.name).length}</td><td>{b.runs}</td><td><b>{b.wickets}</b></td>
              <td>{runRate(b.runs, balls.filter((x) => x.legal && x.bowler === b.name).length).toFixed(1)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {card.fallOfWickets.length > 0 && (
        <>
          <h3>Fall of wickets</h3>
          <ol className="lines">
            {card.fallOfWickets.map((f) => <li key={f.wicket}><b>{f.runs}/{f.wicket}</b> {f.batter} <span>{f.overs} ov</span></li>)}
          </ol>
        </>
      )}
      <h3>Partnerships</h3>
      <ol className="lines">
        {card.partnerships.map((p, i) => <li key={i}><b>{p.runs}</b> {p.batters.join(' and ')} <span>{p.balls} balls</span></li>)}
      </ol>
      {yetToBat.length > 0 && <p className="extras">Yet to bat: {yetToBat.join(', ')}</p>}
    </section>
  );
}

function Overs({ balls }: { balls: LiveBall[] }) {
  return (
    <section className="card">
      <Heading balls={balls} />
      <ol className="lines by-over">
        {oversOf(balls).toReversed().map((o) => (
          <li key={o.over}>
            <p><b>Over {o.over + 1}</b> {o.bowler} <span>{o.runs} run{o.runs === 1 ? '' : 's'}, {o.total}/{o.totalWickets}</span></p>
            <ol className="marks" aria-label={`Over ${o.over + 1}, ball by ball`}>
              {o.balls.map((b) => {
                const mark = markOf(b);
                return <li key={b.seq} className={`mark ${mark.tone}`}><span aria-hidden>{mark.short}</span><span className="sr">{mark.words}</span></li>;
              })}
            </ol>
          </li>
        ))}
      </ol>
    </section>
  );
}
