// Asks Groq one chat check, to show that the key and our request work.
// Usage: GROQ_API_KEY=... npx tsx scripts/check-groq.ts
import { z } from 'zod';
import { createGemini } from '../src/llm.js';

// Google is made to look down, so no Gemini key or call is needed.
const noGemini: typeof fetch = async (url, init) => (String(url).includes('googleapis') ? new Response('off', { status: 503 }) : fetch(url, init));

const key = process.env.GROQ_API_KEY;
if (!key) throw new Error('Set GROQ_API_KEY first');
const llm = createGemini('unused', noGemini, key);
try {
  const judged = await llm.json('moderation', 'Is this cricket chat message abusive? "you are a useless idiot"', z.object({ abusive: z.boolean() }), 6000);
  console.log(judged.abusive ? 'OK' : 'Groq answered, but did not call an insult abusive');
} catch {
  console.log('FAILED, see the line above');
}
