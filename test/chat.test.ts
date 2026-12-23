import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { hasBlockedWord } from '../src/chat.js';
import { BlockedError } from '../src/llm.js';
import { seedDemoMatch } from '../src/matches.js';
import { createApi, fakeLlm, pool, resetDatabase, signup } from './helpers.js';

describe('word list', () => {
  it.each(['tera ghar aake tujhe maarunga', 'You are a worthless person and everyone here hates you', 'tu ekdum nikamma aur ghatiya insaan hai',
    'i will kill you', "I'll find you", 'jaan se maar dunga', 'tujhe maar dalenge', 'you are pathetic', 'nobody likes you', 'ghatiya aadmi',
    'tum log bilkul bekaar aur bewakoof ho', 'tu bewakoof hai'])(
    'blocks the threat or insult %s', (text) => expect(hasBlockedWord(text)).toBe(true));
  it.each(['Rohit aaj chhakke maarunga', 'Bumrah will kill you with that yorker', 'ghatiya shot tha', 'what a worthless review',
    'you are a legend', 'everyone here hates that umpire', 'nikamma fielding today', 'we will find you a better keeper', 'I will kill time till the next over', 'bewakoof shot selection', 'tum dekhna, Hawks jeetenge'])(
    'allows the cricket talk %s', (text) => expect(hasBlockedWord(text)).toBe(false));
  it.each(['fuck off', 'FUUUCK', 'f u c k you', 'f.u.c.k', 'sh1t umpire', 'you b!tch', 'madarchod', 'behen chod', 'tu chutiya hai', 'kill yourself'])(
    'blocks %s', (text) => expect(hasBlockedWord(text)).toBe(true));
  it.each(['What a shot!', 'Six and out', 'a big hit', 'Scunthorpe', 'class act', 
    'He is hitting it well', 'kya shot hai bhai', 'S. K. Rao is on fire', 'pushing the shift', 'rubbish bowling', 'ये शानदार था'])(
    'allows %s', (text) => expect(hasBlockedWord(text)).toBe(false));
});

const { llm, calls } = fakeLlm((_job, prompt) => {
  if (prompt.includes('trigger-block')) throw new BlockedError('blocked');
  if (prompt.includes('trigger-crash')) throw new Error('timeout');
  return { abusive: prompt.includes('your family is trash') };
});
const api = createApi(llm);
let asha: { Authorization: string };
let bilal: { Authorization: string };
const say = (who: Record<string, string>, text: unknown) => api.post('/api/matches/demo/chat').set(who).send({ text });
const history = async () => (await api.get('/api/matches/demo/chat')).body.messages.map((m: { text: string }) => m.text);

beforeAll(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  await resetDatabase();
  await seedDemoMatch(pool, 20);
  asha = await signup(api, 'Asha');
  bilal = await signup(api, 'Bilal');
});
beforeEach(() => pool.query('TRUNCATE chat_messages'));
afterAll(() => pool.end());

it('posts a message and lists it', async () => {
  const res = await say(asha, '  What a shot!  ');
  expect(res.status).toBe(201);
  expect(res.body.message).toMatchObject({ name: 'Asha', text: 'What a shot!', at: expect.any(Number) });
  expect(await history()).toEqual(['What a shot!']);
});
it('allows 5 messages in 10 seconds, even when 12 arrive together', async () => {
  const results = await Promise.all(Array.from({ length: 12 }, (_, i) => say(asha, `hello ${i}`)));
  expect(results.filter((r) => r.status === 201)).toHaveLength(5);
  expect(results.filter((r) => r.status === 429)).toHaveLength(7);
  expect((await say(bilal, 'hi')).status).toBe(201);
  await pool.query("UPDATE chat_messages SET created_at = created_at - interval '10 seconds'");
  expect((await say(asha, 'back again')).status).toBe(201);
});
it('blocks abuse with 422 and never shows it', async () => {
  const before = calls.length;
  expect((await say(asha, 'fuck this')).status).toBe(422);
  expect(calls.length).toBe(before); // the word list did not need the AI
  expect((await say(asha, 'your family is trash')).status).toBe(422);
  expect((await say(asha, 'trigger-block')).status).toBe(422);
  expect(await history()).toEqual([]);
});
it('stays open when the AI is down', async () => {
  expect((await say(asha, 'trigger-crash but polite')).status).toBe(201);
});
it('rejects strangers, empty text and long text', async () => {
  expect((await say({}, 'hi')).status).toBe(401);
  expect((await say(asha, '   ')).status).toBe(400);
  expect((await say(asha, 'x'.repeat(301))).status).toBe(400);
  expect((await say(asha, 7)).status).toBe(400);
  expect((await api.post('/api/matches/none/chat').set(asha).send({ text: 'hi' })).status).toBe(404);
});
it('refuses an abusive name at signup', async () => {
  const res = await api.post('/api/auth/signup').send({ email: 'x@example.com', password: 'secret1', name: 'fuck you' });
  expect(res.status).toBe(400);
});
