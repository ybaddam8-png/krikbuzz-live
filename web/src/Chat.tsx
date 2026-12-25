import { useCallback, useEffect, useState, type SubmitEvent } from 'react';
import type { ChatMessage } from '../../src/chat.js';
import { api, ApiError, type Session } from './api.js';
import { AuthForm } from './AuthForm.js';

const reportedByMe = new Set<string>(); // kept while the page is open, so a change of tab does not forget

/** "2:54 pm", with the day in front when it was not today. */
const timeOf = (at: number) => {
  const then = new Date(at);
  const day = then.toDateString() === new Date().toDateString() ? {} : { day: 'numeric', month: 'short' } as const;
  return then.toLocaleString([], { ...day, hour: 'numeric', minute: '2-digit' });
};

export function Chat({ matchId, session, messages, addMessages, isLive, onLogin, onExpired }: {
  matchId: string; session: Session | null;
  messages: ChatMessage[]; addMessages: (more: ChatMessage[]) => void; // oldest first, kept up to date by the live connection
  isLive: boolean; onLogin: (session: Session) => void; onExpired: () => void;
}) {
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [wantsLogin, setWantsLogin] = useState(false);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [, redraw] = useState(0);
  const path = `/matches/${matchId}/chat`;

  const load = useCallback(() => {
    api<{ messages: ChatMessage[] }>(path)
      .then((r) => { addMessages(r.messages); setState('ready'); }, () => setState('failed'));
  }, [path, addMessages]);
  useEffect(() => { if (isLive) load(); }, [isLive, load]); // also after a reconnect, which may have missed messages

  async function send(event: SubmitEvent) {
    event.preventDefault();
    if (sending || !session || !text.trim()) return;
    setSending(true);
    setError('');
    try {
      const { message } = await api<{ message: ChatMessage }>(path, { token: session.token, body: { text } });
      addMessages([message]);
      setText('');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) onExpired();
      else setError((err as Error).message); // the text stays, so it can be changed and sent again
    } finally {
      setSending(false);
    }
  }

  async function report(id: string) {
    if (!session || reportedByMe.has(id)) return;
    setError('');
    try {
      await api(`${path}/${id}/report`, { token: session.token, body: {} });
      reportedByMe.add(id);
      redraw((n) => n + 1);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) onExpired();
      else setError((err as Error).message);
    }
  }

  return (
    <>
      {!session && wantsLogin && <AuthForm title="Log in to chat" hint="Your name is shown beside your messages." onLogin={onLogin} />}
      <section className="panel" aria-labelledby="chat">
        <h2 id="chat">Fan chat</h2>
        <p className="hint">Be kind. Abuse, threats, links and phone numbers are blocked. Messages are checked automatically, with AI.</p>
        {session ? (
          <form className="send" onSubmit={send}>
            <label>Your message
              <input value={text} onChange={(e) => setText(e.target.value)} maxLength={300} autoComplete="off" autoFocus={wantsLogin} />
            </label>
            <button className="primary" aria-disabled={sending || !text.trim()}>{sending ? 'Sending…' : 'Send'}</button>
          </form>
        ) : !wantsLogin && <button type="button" className="primary" onClick={() => setWantsLogin(true)}>Log in to chat</button>}
        {error && <p className="error" role="alert">{error}</p>}

        {state === 'failed' && (
          <p className="error" role="alert">The chat didn't load. <button type="button" className="link" onClick={load}>Try again</button></p>
        )}
        {messages.length === 0 && state === 'loading' && <p className="hint" role="status">Loading the chat…</p>}
        {messages.length === 0 && state === 'ready' && <p className="hint">No messages yet. Say the first word.</p>}
        {/* Focusable, because beside the ball feed it scrolls on its own. */}
        <div role="log" aria-label="Messages, newest first" tabIndex={0}>
          <ol className="messages">
            {messages.toReversed().map((m) => (
              <li key={m.id} className={m.userId === session?.user.id ? 'me' : undefined}>
                <span className="who">{m.name}{m.userId === session?.user.id && ' (you)'} <time dateTime={new Date(m.at).toISOString()}>{timeOf(m.at)}</time></span>
                {reportedByMe.has(m.id) ? <span className="hint">Hidden because you reported it.</span> : m.text}
                {session && m.userId !== session.user.id && (
                  <button type="button" className="report" aria-disabled={reportedByMe.has(m.id)} onClick={() => void report(m.id)}
                    aria-label={reportedByMe.has(m.id) ? `Reported message from ${m.name}` : `Report message from ${m.name}`}>
                    {reportedByMe.has(m.id) ? 'Reported' : 'Report'}
                  </button>
                )}
              </li>
            ))}
          </ol>
        </div>
      </section>
    </>
  );
}
