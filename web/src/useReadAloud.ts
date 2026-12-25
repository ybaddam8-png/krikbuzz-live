import { useEffect, useState } from 'react';
import type { LiveBall } from '../../src/matches.js';
import { milestones, situations } from '../../src/situation.js';

const canSpeak = typeof speechSynthesis !== 'undefined';
const say = (words: string) => speechSynthesis.speak(new SpeechSynthesisUtterance(words));

/** Audio commentary: speaks each ball as it arrives live, on whichever tab the fan is. */
export function useReadAloud(balls: LiveBall[] | null, oversPerInnings: number, freshSeq: number) {
  const ball = balls?.at(-1);
  const [on, setOn] = useState(false);

  useEffect(() => {
    if (!on || !ball || ball.seq !== freshSeq) return; // replayed balls stay quiet
    const reached = milestones(balls!).get(ball.seq);
    const isBig = reached || ball.wicket !== null || ball.batRuns >= 4 || ball.overComplete;
    if (speechSynthesis.speaking && !isBig) return; // better to skip a single than to fall behind
    speechSynthesis.cancel();
    const now = (ball.wicket || !reached) && situations(balls!, oversPerInnings).get(ball.seq);
    say([ball.commentary, now, reached, ball.overComplete && !ball.wicket && `${ball.score.runs} for ${ball.score.wickets}.`].filter(Boolean).join(' '));
  }, [on, balls, ball, oversPerInnings, freshSeq]);

  function toggle() {
    speechSynthesis.cancel();
    if (!on) say('Commentary on.'); // phones allow speech only once a tap has started it
    setOn(!on);
  }

  return canSpeak ? { on, toggle } : null;
}
