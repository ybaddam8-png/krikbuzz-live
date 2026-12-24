// Asks each backup AI service one chat check, to show that its key and our request work.
// Usage: GROQ_API_KEY=... OPENROUTER_API_KEY=... npx tsx scripts/check-backups.ts
import { z } from 'zod';
import { createGemini } from '../src/llm.js';

// Google is made to look down, so no Gemini key or call is needed.
const noGemini: typeof fetch = async (url, init) => (String(url).includes('googleapis') ? new Response('off', { status: 503 }) : fetch(url, init));

const keys = { groq: process.env.GROQ_API_KEY, openrouter: process.env.OPENROUTER_API_KEY };
for (const [name, key] of Object.entries(keys)) {
  if (!key) {
    console.log(`${name}: no key set`);
    continue;
  }
  const llm = createGemini('unused', noGemini, { [name]: key });
  try {
    const judged = await llm.json('moderation', 'Is this cricket chat message abusive? "you are a useless idiot"', z.object({ abusive: z.boolean() }), 6000);
    console.log(`${name}: ${judged.abusive ? 'OK' : 'answered, but did not call an insult abusive'}`);
  } catch {
    console.log(`${name}: FAILED, see the line above`);
  }
}
