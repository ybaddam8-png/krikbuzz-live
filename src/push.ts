// Wicket alerts with Web Push: the browser hands us an address at its maker's push service, and we
// post an encrypted message there. It arrives even when the app is closed.
import type pg from 'pg';
import { generateVAPIDKeys, sendNotification } from 'web-push';
import { z } from 'zod';
import type { LiveBall } from './matches.js';

const MAX_SUBSCRIPTIONS = 1000;

// The server calls whatever address it is given, so only the push services of real browsers are
// accepted. Without this, anyone could make the server send requests to addresses of their choosing.
const PUSH_HOSTS = /^(?:fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)$/;

const endpoint = z.url().max(1000).refine((value) => {
  const url = URL.parse(value);
  return url?.protocol === 'https:' && url.port === '' && PUSH_HOSTS.test(url.hostname);
}, 'not a browser push service');
const base64url = z.string().regex(/^[\w-]{10,200}={0,2}$/);
export const Subscription = z.object({ endpoint, keys: z.object({ p256dh: base64url, auth: base64url }) });
export const Unsubscribe = z.object({ endpoint });

/** The key pair that proves alerts come from us. Made on first use and shared by every server. */
export async function pushKeys(pool: pg.Pool): Promise<{ publicKey: string; privateKey: string }> {
  await pool.query("INSERT INTO settings (name, value) VALUES ('push-keys', $1) ON CONFLICT DO NOTHING", [generateVAPIDKeys()]);
  const { rows } = await pool.query("SELECT value FROM settings WHERE name = 'push-keys'");
  return rows[0].value;
}

export async function subscribe(pool: pg.Pool, { endpoint: url, keys }: z.infer<typeof Subscription>) {
  await pool.query('INSERT INTO push_subscriptions (endpoint, keys) VALUES ($1, $2) ON CONFLICT (endpoint) DO UPDATE SET keys = $2', [url, keys]);
  // The newest are kept, so filling the table with junk cannot grow it without end.
  await pool.query('DELETE FROM push_subscriptions WHERE endpoint IN (SELECT endpoint FROM push_subscriptions ORDER BY created_at DESC OFFSET $1)', [MAX_SUBSCRIPTIONS]);
}

export const unsubscribe = (pool: pg.Pool, url: string) => pool.query('DELETE FROM push_subscriptions WHERE endpoint = $1', [url]);

export async function sendWicketAlert(pool: pg.Pool, ball: LiveBall, send: typeof sendNotification = sendNotification) {
  if (!ball.wicket) return;
  const { rows } = await pool.query<{ endpoint: string; keys: { p256dh: string; auth: string } }>('SELECT endpoint, keys FROM push_subscriptions');
  if (!rows.length) return;
  const { score, battingTeam, wicket } = ball;
  const payload = JSON.stringify({ title: 'Wicket!', body: `${wicket.batter} is out. ${battingTeam} ${score.runs}/${score.wickets} after ${score.overs} overs.` });
  const options = {
    // Azure sets WEBSITE_HOSTNAME. Push services want to know who to contact about a sender.
    vapidDetails: { subject: `https://${process.env.WEBSITE_HOSTNAME ?? 'example.com'}`, ...(await pushKeys(pool)) },
    TTL: 60, // a wicket is old news after a minute
    topic: 'wicket', // an undelivered alert is replaced by the next one
    timeout: 5000,
  };
  for (let i = 0; i < rows.length; i += 50) {
    await Promise.all(rows.slice(i, i + 50).map((to) => send(to, payload, options).catch(async (err: { statusCode?: number; message: string }) => {
      // 404 and 410 mean the fan turned alerts off or the browser dropped them.
      if (err.statusCode === 404 || err.statusCode === 410) await unsubscribe(pool, to.endpoint);
      else console.error('wicket alert not sent:', err.message);
    })));
  }
}
