import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../web/src/api.js';

const answers = (body: string | null, status: number) => vi.stubGlobal('fetch', async () => new Response(body, { status }));
afterEach(() => { vi.unstubAllGlobals(); });

// Seen in Firefox: the page took half an answer for an empty one, and lost the fan's guesses without a word.
it('says so in words when the connection breaks in the middle of an answer', async () => {
  answers('{"predictions": [{"over": 4, "buck', 200);
  await expect(api('/x')).rejects.toMatchObject({ status: 0, message: "We can't reach the server. Check your connection and try again." });
});

it('passes on the answer, the reason of a refusal, and plain words for an error page', async () => {
  answers('{"answer": "Mumbai are 12/0"}', 200);
  expect(await api('/x')).toEqual({ answer: 'Mumbai are 12/0' });
  answers(null, 204); // a report of a message is answered with nothing
  expect(await api('/x')).toBe(null);
  answers('{"error": "That over has already started"}', 409);
  await expect(api('/x')).rejects.toMatchObject({ status: 409, message: 'That over has already started' });
  answers('<html>Bad gateway</html>', 502);
  await expect(api('/x')).rejects.toMatchObject({ status: 502, message: 'Something went wrong. Please try again.' });
});
