import { useRef, useState, type SubmitEvent } from 'react';
import { api } from './api.js';
import type { LiveBall } from '../../src/matches.js';
import { markOf } from './ballText.js';
import { pointOf } from './Rewind.js';
import { speak, useVoice } from './useVoice.js';

const EXAMPLES = ['What is the score?', 'Who is the top scorer?', 'Which over was the biggest?'];

export function Ask({ matchId, balls, at }: {
  matchId: string; balls: LiveBall[];
  at: LiveBall | null; // the ball the fan has rewound to, or null when live
}) {
  const [text, setText] = useState('');
  const [asking, setAsking] = useState('');
  const last = useRef<string[]>([]); // the last question and answer, so "his" means someone
  const [error, setError] = useState('');
  const [answers, setAnswers] = useState<{ question: string; answer: string; balls: number[] }[]>([]); // newest first

  const voice = useVoice({
    onText: setText,
    onDone: (question) => void ask(question, true),
    onProblem: setError,
  });

  async function ask(question: string, aloud = false) {
    if (asking || !question.trim()) return;
    setAsking(question);
    setError('');
    try {
      const reply = await api<{ answer: string; balls: number[] }>(`/matches/${matchId}/ask`, { body: { question, upto: at?.seq, before: last.current } });
      last.current = [question, reply.answer.slice(0, 600)];
      setAnswers((list) => [{ question: at ? `${question} (at ${pointOf(at)})` : question, ...reply }, ...list]);
      setText('');
      if (aloud) speak(reply.answer);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setAsking('');
    }
  }

  return (
    <section className="panel" aria-labelledby="ask">
      <h2 id="ask">Ask the match</h2>
      <p className="hint">Ask in English or Hinglish. Every number comes from the balls bowled, never from the AI.</p>
      <form className="send" onSubmit={(e: SubmitEvent) => { e.preventDefault(); void ask(text); }}>
        <label>Your question
          <input value={text} onChange={(e) => setText(e.target.value)} maxLength={300} autoComplete="off" />
        </label>
        {voice.toggle && (
          <button type="button" className="mic" aria-pressed={voice.listening} aria-label="Ask by voice" onClick={() => { setError(''); voice.toggle!(); }}>
            <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden><path d="M12 15a4 4 0 0 0 4-4V6a4 4 0 0 0-8 0v5a4 4 0 0 0 4 4Zm7-4h-2a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.9V21h2v-3.1a7 7 0 0 0 6-6.9Z" /></svg>
          </button>
        )}
        <button className="primary" aria-disabled={!!asking || !text.trim()}>Ask</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      {voice.listening && <p className="hint" role="status">Listening… ask your question.</p>}
      {asking && <p className="hint" role="status">Working it out…</p>}
      <div role="log" aria-label="Answers, newest first">
        <ol className="answers">
          {answers.map((a, i) => (
            <li key={answers.length - i}><span className="who">{a.question}</span>{a.answer}<Proof balls={balls.filter((b) => a.balls.includes(b.seq))} /></li>
          ))}
        </ol>
      </div>
      <div className="examples" role="group" aria-label="Example questions">
        {EXAMPLES.map((q) => <button key={q} type="button" aria-disabled={!!asking} onClick={() => void ask(q)}>{q}</button>)}
      </div>
    </section>
  );
}

/** The balls behind an answer. Gone once the next match starts, because the page then lets go of the old balls. */
function Proof({ balls }: { balls: LiveBall[] }) {
  if (!balls.length) return null;
  return (
    <details>
      <summary>Worked out from {balls.length} ball{balls.length === 1 ? '' : 's'}</summary>
      <ul tabIndex={0} aria-label="Balls, newest first">
        {balls.toReversed().map((b) => (
          <li key={b.seq}>Innings {b.innings}, {b.over}.{b.ball}: {b.bowler} to {b.striker}, <b>{b.wicket ? `${b.wicket.batter} out` : markOf(b).words}</b></li>
        ))}
      </ul>
    </details>
  );
}
