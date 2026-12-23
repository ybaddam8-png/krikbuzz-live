import { useEffect, useState } from 'react';
import type { LiveBall } from '../../src/matches.js';

const canSpeak = typeof speechSynthesis !== 'undefined';
const say = (words: string) => speechSynthesis.speak(new SpeechSynthesisUtterance(words));

/** Audio commentary: speaks each ball as it arrives live, on whichever tab the fan is. */
export function useReadAloud(ball: LiveBall | undefined, freshSeq: number) {
  const [on, setOn] = useState(false);

  useEffect(() => {
    if (!on || !ball || ball.seq !== freshSeq) return; // replayed balls stay quiet
    const isBig = ball.wicket !== null || ball.batRuns >= 4 || ball.overComplete;
    if (speechSynthesis.speaking && !isBig) return; // better to skip a single than to fall behind
    speechSynthesis.cancel();
    say(ball.overComplete ? `${ball.commentary} ${ball.score.runs} for ${ball.score.wickets}.` : ball.commentary);
  }, [on, ball, freshSeq]);

  function toggle() {
    speechSynthesis.cancel();
    if (!on) say('Commentary on.'); // phones allow speech only once a tap has started it
    setOn(!on);
  }

  return canSpeak ? { on, toggle } : null;
}
