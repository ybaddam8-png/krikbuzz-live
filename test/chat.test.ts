import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { hasBlockedWord, isSimpleCheer, screen } from '../src/filter.js';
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

describe('abuse the first list missed', () => {
  it.each(['fuk u', 'fvck you', 'phuck off', 'fck this', 'fu*k', 'f**k you', 'f ck off', 'sh*t', 'b*tch', 'ass', 'you suck', 'idiot', 'you moron',
    'dumbass', 'jackass', 'wtf', 'stfu', 'gtfo', 'bsdk', 'bc', 'mc', 'mkc', 'bkl', 'madarchot', 'maderchod', 'behnchod', 'betichod', 'chodu', 'laude', 'lodu',
    'lawde', 'chutia', 'chutya', 'chu tiya', 'randwa', 'kutta', 'kutte', 'kutiya', 'suar', 'भोसडीके', 'मादरचोद', 'बहनचोद', 'चूतिया', 'गांडू', 'रंडी', 'कुत्ता', 'हरामी',
    'lanja', 'తు లంజ', 'தேவடியா', 'fu\u0441k', 'f\u200buck', 'ｆｕｃｋ', 'asssss', 'idiooot', 'porn', 'send nudes', 'sex chat', 'hang yourself', 'drink poison',
    'i hope you die', 'nazi', 'terrorist community', 'you people are pigs', 'black monkey', 'chinki', 'piss off', 'screw you', 'you loser', 'shut up you stupid fool', '🖕',
    'bhenchod umpire', 'bhen chod', 'bhainchod', 'bhanchod', 'bhnchod', 'bahenchod', 'bhenchot', 'maa chod', 'teri maa ki chut'])(
    'blocks %s', (text) => expect(screen(text)).toBe('abusive'));
  it.each(['chakka!', 'kya chakka maara', 'chauka chakka', 'pass the bat', 'Dick Fernandes bowling', 'die hard fan', 'kill the run rate', 'the assist was class',
    'peacock', 'shoot', 'sheet', 'chhod do yaar', 'dengue season', 'लंदन से', 'good*', '*great* shot', 'we are not losers', 'stupid shot', 'Sussex by the sea', 'won by 10 runs',
    'Last 10 balls: 1 4 6 0 1 1 2 4 6 1', '6 6 6 4 4 1 0 0 2 4', '30 40 50 60 70', 'Need 455 to win', 'This over is suicidal',
    'been chosen to bowl', 'on the bench today', 'maa chhod do yaar'])(
    'still allows %s', (text) => expect(screen(text)).toBeNull());
  it.each(['visit www.spam.com', 'free money http://bit.ly/x', 'join spam.xyz now', 'call me 98765 43210', 'ring +91 9876543210', '987-654-3210 is my number', 'mail me at a.b@example.in'])(
    'refuses the link or contact detail in %s', (text) => expect(screen(text)).toBe('contact'));
  it.each(['I want to die', 'i am going to kill myself', 'thinking about suicide', 'I feel so suicidal', 'mujhe marna chahta hu', 'आत्महत्या'])(
    'reads %s as someone who needs help', (text) => expect(screen(text)).toBe('self-harm'));
  it.each(['suicidal running there', 'that was a suicide run', 'this match is killing me'])(
    'does not take %s for that', (text) => expect(screen(text)).toBeNull());
  it.each(['Come on Hawks!', 'What a shot!', 'Go Monsoons 🔥', 'kya shot hai bhai', 'Aarav Kulkarni is superb', 'hello 3', 'test message 2'])(
    'knows %s is a simple cheer', (text) => expect(isSimpleCheer(text)).toBe(true));
  // Held on the live site while the AI's minute of calls was used up.
  it.each(['Last 10 balls: 1 4 6 0 1 1 2 4 6 1', 'Need 455 to win', 'Need 42 off 18 to win', 'Terrible over, wake up lads',
    'they need 20 more from 12 balls', '2 wickets left', 'bad over'])(
    'lets the match talk "%s" through without the AI', (text) => expect(isSimpleCheer(text)).toBe(true));
  it.each(['you are terrible', 'you terrible lads', 'wake up you', 'they are bad', 'he is so slow', 'u r bad', 'go back up north'])(
    'holds "%s" for the AI, as it could be aimed at someone', (text) => expect(isSimpleCheer(text)).toBe(false));
  it.each(['your family is trash', 'go back home', 'you are ugly', 'fuck', 'the umpire is paid by them'])(
    'does not treat %s as a cheer', (text) => expect(isSimpleCheer(text)).toBe(false));
});

describe('names at sign-up', () => {
  // All real names that the chat's short Hindi abuse words would otherwise catch.
  it.each(['B C Roy', 'M C Mary Kom', 'Raman BC', 'Mc Donald', 'Erik Lund', 'Randi Kaur', 'Site Check'])(
    'allows %s', (name) => expect(screen(name, 'name')).toBeNull());
  it.each(['lund', 'randi', 'bc', 'MC BC', 'teri randi', 'tera lund', 'chutiya Roy', 'Roy fuck'])(
    'still refuses %s', (name) => expect(screen(name, 'name')).toBe('abusive'));
  it('keeps those words blocked in chat', () => expect(screen('bc kya shot tha')).toBe('abusive'));
});

const { llm, calls } = fakeLlm((_job, prompt) => {
  if (prompt.includes('trigger-block')) throw new BlockedError('blocked');
  if (prompt.includes('trigger-crash') || prompt.includes('ai is down')) throw new Error('timeout');
  if (prompt.includes('nothing matters any more')) return { abusive: false, selfHarm: true };
  return { abusive: prompt.includes('your family is trash') || prompt.includes('Sneaky Insult') };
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
beforeEach(() => pool.query('TRUNCATE chat_messages CASCADE'));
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
it('lets only simple cheers through when the AI cannot answer', async () => {
  vi.spyOn(llm, 'json').mockRejectedValue(new Error('out of quota'));
  expect((await say(asha, 'Come on Hawks!')).status).toBe(201);
  const held = await say(asha, 'the ai is down, your family is awful');
  expect(held.status).toBe(503);
  expect(held.body.error).toContain('try again');
  expect(await history()).toEqual(['Come on Hawks!']);
  vi.mocked(llm.json).mockRestore();
});
it('answers talk of self-harm with a helpline, and posts nothing', async () => {
  for (const text of ['I want to die', 'nothing matters any more']) {
    const res = await say(asha, text);
    expect(res.status).toBe(422);
    expect(res.body.error).toContain('14416');
  }
  expect(await history()).toEqual([]);
  const { rows } = await pool.query("SELECT text, status FROM chat_messages");
  expect(rows.every((r) => r.text === '' && r.status === 'pending')).toBe(true); // nothing kept, nothing held against them
  const asked = await api.post('/api/matches/demo/ask').send({ question: 'I want to die' });
  expect(asked.body.answer).toContain('14416');
});
it('makes a fan wait after 5 blocked messages', async () => {
  for (let i = 0; i < 5; i++) {
    expect((await say(asha, `fuck ${i}`)).status).toBe(422);
    await pool.query("UPDATE chat_messages SET created_at = created_at - interval '11 seconds'");
  }
  const res = await say(asha, 'Come on Hawks!');
  expect(res.status).toBe(429);
  expect(res.headers['retry-after']).toBe('120');
  expect((await say(bilal, 'Come on Hawks!')).status).toBe(201);
  await pool.query("UPDATE chat_messages SET created_at = created_at - interval '2 minutes'");
  expect((await say(asha, 'Come on Hawks!')).status).toBe(201);
});
it('hides a message once 3 different fans report it', async () => {
  const { id } = (await say(asha, 'Hawks are finished')).body.message;
  const report = (who: Record<string, string>, message = id) => api.post(`/api/matches/demo/chat/${message}/report`).set(who).send({});
  expect((await report({})).status).toBe(401);
  expect((await report(asha)).status).toBe(400); // not your own
  expect((await report(bilal)).status).toBe(204);
  expect((await report(bilal)).status).toBe(204); // once per fan
  expect(await history()).toHaveLength(1);
  expect((await report(await signup(api, 'Chitra'))).status).toBe(204);
  expect((await report(await signup(api, 'Dev'))).status).toBe(204);
  expect(await history()).toEqual([]);
  expect((await report(bilal, '999999')).status).toBe(404);
  expect((await report(bilal, 'abc')).status).toBe(400);
});
it('also screens messages saved before a rule was added', async () => {
  await say(asha, 'Come on Hawks!');
  await pool.query("UPDATE chat_messages SET text = 'you idiot'");
  expect(await history()).toEqual([]);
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
it.each(['Admin', 'Krikbuzz Official', 'Moderator', 'xX chutiya Xx', 'www.spam.com', 'Sneaky Insult'])('refuses the name %s at signup', async (name) => {
  const res = await api.post('/api/auth/signup').send({ email: 'y@example.com', password: 'secret1', name });
  expect(res.status).toBe(400);
});

it('asks the AI about a name as a name, not as a chat message that could be spam', async () => {
  calls.length = 0;
  const res = await api.post('/api/auth/signup').send({ email: 'z@example.com', password: 'secret1', name: 'Erik Lund' });
  expect(res.status).toBe(201);
  expect(calls[0]!.prompt).toContain('display name');
  expect(calls[0]!.prompt).not.toContain('spam');
});

it('lets only simple cheers through when no AI is set up at all', async () => {
  const noAi = createApi(null);
  const post = (text: string) => noAi.post('/api/matches/demo/chat').set(bilal).send({ text });
  expect((await post('Come on Hawks!')).status).toBe(201);
  expect((await post('your family is awful')).status).toBe(503);
});

describe('messages nobody can see', () => {
  it('refuses a message or a name made only of invisible characters', async () => {
    await resetDatabase();
    await seedDemoMatch(pool, 20);
    const api = createApi(fakeLlm(() => ({ abusive: false })).llm);
    const token = await signup(api, 'Seen');
    const send = (text: string) => api.post('/api/matches/demo/chat').set(token).send({ text });
    for (const text of ['\u200b\u200b', '\u2060 \ufeff', '\u3164\u3164', '\u202e']) expect((await send(text)).status).toBe(400);
    expect((await send('\u202eWhat a shot 🔥')).body.message.text).toBe('What a shot 🔥');
    expect((await api.post('/api/auth/signup').send({ email: 'ghost@example.com', password: 'secret1', name: '\u200b\u200b' })).status).toBe(400);
  });
});
