import { createClient } from 'redis';
import { EVENT_CHANNEL, publishThrough } from './db.js';

/**
 * Redis pub/sub carries events between servers when REDIS_URL is set. Without it, Postgres NOTIFY
 * does the same job and there is nothing else to run.
 */
async function connect(url: string) {
  // With no offline queue, publishing fails at once while Redis is away, and nothing piles up.
  // The ping notices a connection that died without saying so.
  const client = createClient({ url, disableOfflineQueue: true, pingInterval: 25_000 });
  client.on('error', (err: Error) => console.error('redis:', err.message));
  await client.connect(); // keeps trying until Redis answers
  return client;
}

/** Send this server's events to Redis from now on. Returns a function that stops. */
export async function publishToRedis(url: string) {
  const client = await connect(url);
  publishThrough((text) => {
    // Not awaited, so a slow Redis can never hold up a ball. The hubs fetch any ball they missed.
    client.publish(EVENT_CHANNEL, text).catch((err: Error) => console.error('event not sent:', err.message));
  });
  return () => {
    publishThrough(null);
    client.destroy();
  };
}

/** Hear every server's events. onReconnect runs when events may have been missed. */
export async function subscribeToRedis(url: string, onEvent: (text: string) => void, onReconnect: () => void) {
  const client = await connect(url);
  await client.subscribe(EVENT_CHANNEL, onEvent);
  client.on('ready', onReconnect); // by then node-redis has subscribed again
  return () => client.destroy();
}
