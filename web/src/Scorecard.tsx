import type { LiveBall } from '../../src/matches.js';
import { buildScorecard, runRate } from '../../src/scoring.js';

const HOW_OUT = { bowled: 'bowled', caught: 'caught', lbw: 'lbw', stumped: 'stumped', runout: 'run out' };

export function Scorecard({ balls }: { balls: LiveBall[] }) {
  const innings = [2, 1].map((n) => balls.filter((b) => b.innings === n)).filter((own) => own.length > 0);
  return innings.map((own) => <Innings key={own[0]!.innings} balls={own} />);
}

function Innings({ balls }: { balls: LiveBall[] }) {
  const { battingTeam, score } = balls.at(-1)!;
  const card = buildScorecard(balls);
  return (
    <section className="card">
      <h2>{battingTeam} <span>{score.runs}/{score.wickets} ({score.overs})</span></h2>
      <table>
        <thead><tr><th scope="col">Batter</th><th scope="col">Runs</th><th scope="col">Balls</th><th scope="col">4s</th><th scope="col">6s</th></tr></thead>
        <tbody>
          {card.batting.map((b) => (
            <tr key={b.name}>
              <th scope="row">{b.name}<small>{b.out ? HOW_OUT[b.out as keyof typeof HOW_OUT] : 'not out'}</small></th>
              <td><b>{b.runs}</b></td><td>{b.balls}</td><td>{b.fours}</td><td>{b.sixes}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="extras">Extras {card.extras}</p>
      <table>
        <thead><tr><th scope="col">Bowler</th><th scope="col">Overs</th><th scope="col">Runs</th><th scope="col">Wkts</th><th scope="col">Econ</th></tr></thead>
        <tbody>
          {card.bowling.map((b) => (
            <tr key={b.name}>
              <th scope="row">{b.name}</th>
              <td>{b.overs}</td><td>{b.runs}</td><td><b>{b.wickets}</b></td>
              <td>{runRate(b.runs, balls.filter((x) => x.legal && x.bowler === b.name).length).toFixed(1)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
