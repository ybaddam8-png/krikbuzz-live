import { useEffect, useState } from 'react';
import type { LiveBall } from '../../src/matches.js';
import { TEAMS } from '../../src/teams.js';
import { markOf } from './ballText.js';

/** One line of score that takes over at the top of a phone once the big one has scrolled away. A copy, so hidden from screen readers. */
export function SlimScore({ balls }: { balls: LiveBall[] }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const board = document.querySelector('.ground')!;
    const watch = new IntersectionObserver(([e]) => setShown(!e!.isIntersecting), { rootMargin: '-56px 0px 0px' });
    watch.observe(board);
    return () => watch.disconnect();
  }, []);
  const last = balls.at(-1)!;
  const recent = balls.filter((b) => b.innings === last.innings).slice(-4);
  return (
    <div className={`slim ${shown ? 'shown' : ''}`} aria-hidden onClick={() => window.scrollTo({ top: 0 })}>
      <span>{TEAMS.find((t) => t.name === last.battingTeam)!.short}</span> <b>{last.score.runs}/{last.score.wickets}</b> <span>{last.score.overs}</span>
      <span className="slim-balls">{recent.map((b) => { const m = markOf(b); return <i key={b.seq} className={`mark ${m.tone}`}>{m.short}</i>; })}</span>
    </div>
  );
}
