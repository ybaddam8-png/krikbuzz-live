import { useState, type SubmitEvent } from 'react';
import { api } from './api.js';

const EXAMPLES = ['What is the score?', 'Who is the top scorer?', 'Which over was the biggest?'];

export function Ask({ matchId }: { matchId: string }) {
  const [text, setText] = useState('');
  const [asking, setAsking] = useState('');
  const [error, setError] = useState('');
  const [answers, setAnswers] = useState<{ question: string; answer: string }[]>([]); // newest first

  async function ask(question: string) {
    if (asking || !question.trim()) return;
    setAsking(question);
    setError('');
    try {
      const { answer } = await api<{ answer: string }>(`/matches/${matchId}/ask`, { body: { question } });
      setAnswers((list) => [{ question, answer }, ...list]);
      setText('');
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
        <button className="primary" aria-disabled={!!asking || !text.trim()}>Ask</button>
      </form>
      <div className="examples" role="group" aria-label="Example questions">
        {EXAMPLES.map((q) => <button key={q} type="button" aria-disabled={!!asking} onClick={() => void ask(q)}>{q}</button>)}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {asking && <p className="hint" role="status">Working it out…</p>}
      <div role="log" aria-label="Answers, newest first">
        <ol className="messages">
          {answers.map((a, i) => (
            <li key={answers.length - i}><span className="who">{a.question}</span>{a.answer}</li>
          ))}
        </ol>
      </div>
    </section>
  );
}
