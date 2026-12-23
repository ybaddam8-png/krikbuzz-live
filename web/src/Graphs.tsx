import type { LiveBall } from '../../src/matches.js';
import { oversOf, type Over } from '../../src/scoring.js';

// The first innings is always blue and the second orange, in both charts.
const SERIES = ['one', 'two'] as const;
const WIDTH = 340, HEIGHT = 150, LEFT = 30, BOTTOM = 18, TOP = 14;

/** Runs in each over as bars (a "Manhattan"), and the two totals racing each other (a "worm"). */
export function Graphs({ innings }: { innings: LiveBall[][] }) {
  const all = innings.map((balls) => ({ team: balls[0]!.battingTeam, overs: oversOf(balls) }));
  const overs = Math.max(...all.map((i) => i.overs.length), 6);
  const mostInAnOver = Math.max(...all.flatMap((i) => i.overs.map((o) => o.runs)), 12);
  const biggestTotal = Math.max(...all.map((i) => i.overs.at(-1)!.total), 30);
  return (
    <section className="card charts">
      <h2>Run race</h2>
      {all.length > 1 && (
        <ul className="legend">
          {all.map((i, n) => <li key={i.team}><span className={SERIES[n]} aria-hidden /> {i.team}</li>)}
        </ul>
      )}
      <Chart overs={overs} max={biggestTotal} label={`Total runs after each over. ${all.map((i) => `${i.team} ${i.overs.at(-1)!.total}`).join(', ')}.`}>
        {(x, y) => all.map((i, n) => (
          <g key={i.team} className={SERIES[n]}>
            <polyline points={[[0, 0], ...i.overs.map((o) => [o.over + 1, o.total])].map(([over, runs]) => `${x(over!)},${y(runs!)}`).join(' ')} />
            {i.overs.filter((o) => o.wickets > 0).map((o) => (
              <circle key={o.over} cx={x(o.over + 1)} cy={y(o.total)} r="4"><title>{describe(i.team, o)}</title></circle>
            ))}
          </g>
        ))}
      </Chart>
      {all.map((i, n) => (
        <div key={i.team}>
          <h3>{i.team}: runs in each over</h3>
          <Chart overs={overs} max={mostInAnOver} label={`Runs in each over for ${i.team}: ${i.overs.map((o) => o.runs).join(', ')}.`}>
            {(x, y) => (
              <g className={SERIES[n]}>
                {i.overs.map((o) => {
                  const width = x(1) - x(0) - 2;
                  return (
                    <g key={o.over}>
                      <title>{describe(i.team, o)}</title>
                      <rect x={x(o.over) + 1} y={y(o.runs)} width={width} height={Math.max(y(0) - y(o.runs), 1)} rx="2" />
                      {Array.from({ length: o.wickets }, (_, w) => <circle key={w} className="fell" cx={x(o.over + 0.5)} cy={y(o.runs) - 6 - w * 9} r="3.5" />)}
                    </g>
                  );
                })}
              </g>
            )}
          </Chart>
        </div>
      ))}
      <p className="hint">A red dot is a wicket. Every number is listed under Overs.</p>
    </section>
  );
}

const describe = (team: string, o: Over) =>
  `${team}, over ${o.over + 1}: ${o.runs} runs${o.wickets ? `, ${o.wickets} wicket${o.wickets > 1 ? 's' : ''}` : ''}, ${o.total}/${o.totalWickets}`;

/** The shared frame: three grid lines with their values, and over numbers along the bottom. */
function Chart({ overs, max, label, children }: {
  overs: number; max: number; label: string;
  children: (x: (over: number) => number, y: (runs: number) => number) => React.ReactNode;
}) {
  const x = (over: number) => LEFT + (over * (WIDTH - LEFT - 4)) / overs;
  const top = Math.ceil(max / 2) * 2;
  const y = (runs: number) => HEIGHT - BOTTOM - (runs * (HEIGHT - BOTTOM - TOP)) / top;
  return (
    <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label={label}>
      {[0, top / 2, top].map((v) => (
        <g key={v} className="grid">
          <line x1={LEFT} x2={WIDTH - 4} y1={y(v)} y2={y(v)} />
          <text x={LEFT - 6} y={y(v) + 4} textAnchor="end">{v}</text>
        </g>
      ))}
      <g className="grid">
        {Array.from({ length: overs }, (_, i) => i + 1).filter((o) => o === 1 || o % 5 === 0).map((o) => (
          <text key={o} x={x(o - 0.5)} y={HEIGHT - 4} textAnchor="middle">{o}</text>
        ))}
      </g>
      {children(x, y)}
    </svg>
  );
}
