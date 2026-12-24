import request from 'supertest';
import { createApp, type AppOptions } from '../src/app.js';
import { createAsker } from '../src/ask.js';
import { createModerator } from '../src/chat.js';
import { createPool, migrate } from '../src/db.js';
import type { Job, Llm } from '../src/llm.js';
import { bowl } from '../src/matches.js';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('Set TEST_DATABASE_URL to an empty Postgres database. The tests wipe it.');
if (!new URL(url).pathname.includes('test')) throw new Error('The test database must have "test" in its name.');

export const databaseUrl = url;
export const pool = createPool(url);
export const secret = 'test-secret-that-is-32-characters-long';

export async function resetDatabase() {
  await pool.query(
    'DROP TABLE IF EXISTS push_subscriptions, settings, innings_summaries, commentary, chat_reports, chat_messages, predictions, balls, matches, users CASCADE');
  await migrate(pool);
  await migrate(pool); // safe to run on every start
}

/** A stand-in for Gemini. The tests decide what it answers, or make it throw. */
export const fakeLlm = (answer: (job: Job, prompt: string) => unknown) => {
  const calls: { job: Job; prompt: string }[] = [];
  const llm: Llm = {
    async json(job, prompt, shape) {
      calls.push({ job, prompt });
      return shape.parse(await answer(job, prompt));
    },
  };
  return { llm, calls };
};

export const createApi = (llm: Llm | null = null, keepRounds = 3, more: Partial<AppOptions> = {}) => request(createApp({
  ...more, pool, jwtSecret: secret, moderate: createModerator(llm), ask: createAsker(pool, llm),
  bowlBall: (id) => bowl(pool, id, keepRounds),
}));

export async function signup(api: ReturnType<typeof createApi>, name: string): Promise<{ Authorization: string }> {
  const res = await api.post('/api/auth/signup').send({ email: `${name}@example.com`, password: 'secret1', name });
  return { Authorization: `Bearer ${res.body.token}` };
}
