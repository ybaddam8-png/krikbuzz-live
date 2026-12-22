import { useState, type SubmitEvent } from 'react';
import { api } from './api.js';
import { speak, useVoice } from './useVoice.js';

const EXAMPLES = ['What is the score?', 'Who is the top scorer?', 'Which over was the biggest?'];

export function Ask({ matchId }: { matchId: string }) {
  const [text, setText] = useState('');
  const [asking, setAsking] = useState('');
  const [error, setError] = useState('');
  const [answers, setAnswers] = useState<{ question: string; answer: string }[]>([]); // newest first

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
      const { answer } = await api<{ answer: string }>(`/matches/${matchId}/ask`, { body: { question } });
      setAnswers((list) => [{ question, answer }, ...list]);
      setText('');
      if (aloud) speak(answer);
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
            <li key={answers.length - i}><span className="who">{a.question}</span>{a.answer}</li>
          ))}
        </ol>
      </div>
      <div className="examples" role="group" aria-label="Example questions">
        {EXAMPLES.map((q) => <button key={q} type="button" aria-disabled={!!asking} onClick={() => void ask(q)}>{q}</button>)}
      </div>
    </section>
  );
}
