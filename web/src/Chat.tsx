import { useCallback, useEffect, useState, type SubmitEvent } from 'react';
import type { ChatMessage } from '../../src/chat.js';
import { api, ApiError, type Session } from './api.js';
import { AuthForm } from './AuthForm.js';

const timeOf = (at: number) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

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

  return (
    <>
      {!session && wantsLogin && <AuthForm title="Log in to chat" hint="Your name is shown beside your messages." onLogin={onLogin} />}
      <section className="panel" aria-labelledby="chat">
        <h2 id="chat">Fan chat</h2>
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
        <div role="log" aria-label="Messages, newest first">
          <ol className="messages">
            {messages.toReversed().map((m) => (
              <li key={m.id} className={m.userId === session?.user.id ? 'me' : undefined}>
                <span className="who">{m.name}{m.userId === session?.user.id && ' (you)'} <time dateTime={new Date(m.at).toISOString()}>{timeOf(m.at)}</time></span>
                {m.text}
              </li>
            ))}
          </ol>
        </div>
      </section>
    </>
  );
}
