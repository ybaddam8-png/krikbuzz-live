import { useState, type SubmitEvent } from 'react';
import { api, type Session } from './api.js';

export function AuthForm({ title, hint, onLogin }: { title: string; hint: string; onLogin: (session: Session) => void }) {
  const [isNew, setIsNew] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function enter(path: string, body: object) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      onLogin(await api<Session>(path, { body }));
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    void enter(isNew ? '/auth/signup' : '/auth/login', Object.fromEntries(new FormData(event.currentTarget)));
  }

  return (
    <form className="panel" onSubmit={submit}>
      <h2>{isNew ? 'Create an account' : title}</h2>
      <p className="hint">{hint}</p>
      <button type="button" className="demo" aria-disabled={busy} onClick={() => void enter('/auth/demo', {})}>Try as a demo fan</button>
      <p className="hint">One tap, no email. You get a new guest name each time.</p>
      {isNew && (
        <label>Name on the leaderboard
          <input name="name" autoComplete="nickname" maxLength={60} required />
        </label>
      )}
      <label>Email
        <input name="email" type="email" autoComplete="email" maxLength={254} required />
      </label>
      <label>{isNew ? 'Password (at least 6 characters)' : 'Password'}
        <input name="password" type="password" autoComplete={isNew ? 'new-password' : 'current-password'} minLength={isNew ? 6 : undefined} maxLength={200} required />
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="primary" aria-disabled={busy}>{busy ? 'One moment…' : isNew ? 'Create account' : 'Log in'}</button>
      <button type="button" className="link" onClick={() => { setIsNew(!isNew); setError(''); }}>
        {isNew ? 'I already have an account' : 'New here? Create an account'}
      </button>
    </form>
  );
}
