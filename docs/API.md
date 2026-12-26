# API

Every route and message shape is in [`openapi.yaml`](openapi.yaml). Paste it into https://editor.swagger.io to browse it. `test/contract.test.ts` checks that it names every route of the server.

## Choices the brief left open

- **Overs count from 0.** The ball shown as `4.3` has `over: 4`.
- **`seq` never resets.** When a match ends, the next one starts with the same id and the next seq.
- **Ball history covers the current match and the two before it** (`KEEP_ROUNDS`). `?since=0` returns every ball in that window.
- **Nobody can choose what happens in the match.** The admin-only `POST /simulate` brings the next ball early, but a secret seed has already decided that ball.
- **Signup always creates a fan.** The admin login comes only from environment variables.
- **Ten failed logins block that email from that address for 10 minutes** (429). Other addresses are not affected, so guessing at a public test login locks out nobody else.
- **Fans can predict any over of the current match that has not started.** `predictionWindow` on `GET /api/matches/:id` gives the next one. An over starts with its first delivery, even a wide. During the last over of a match it gives the first over of the next match, with its `round`.
- **"3 for the next one" means the bucket beside the right one, on either side.**
- **A locked or repeated prediction returns 409**, with `code` set to `locked` or `duplicate`.
- **An over cut short is scored on the runs it produced.** Guesses for overs that are never bowled earn 0.
- **The leaderboard adds up every match played under the same id**, so points survive when the demo restarts. The page opens on the match being played, which is `GET /leaderboard?match=current`.
- **The chat limit counts blocked messages too**, so abuse cannot be used to flood the moderator.
- **If the AI is down or no key is set, chat takes only simple cheers**, so nothing unchecked is posted. Commentary uses lines written by hand, and Ask uses keywords.
- **The AI's commentary line is only about the ball.** The sentence after it, such as "The Hawks need 85 from 38 balls.", is worked out from the balls by `src/situation.ts` and sent as `situation`, so no figure in the feed comes from the AI.
- **Ask covers the current match**, plus who won the one before. It needs no login, and counts overs from 1 as fans do. "His" means the one player in the last question or its answer, and Ask says so when it cannot tell. "They" means the team in it. One message may hold up to four questions, and all of them are answered, or none is. "Sixes in the match" counts both innings, while an over with no innings named means the current one. When it cannot keep to the over, innings or bowler asked about, it refuses.
- **`POST /ask` also returns `balls`**, the `seq` of every ball behind the answer, so a fan can check it. `answer` is as the brief asks.
- **How other fans guessed is shown only for an over that has started**, so nobody can copy the crowd. `GET /api/matches/:id/predictions/split` takes no over number for that reason.
- **`/ws` needs no login.** The score is public. Without `since`, a fan starts at the next ball.

## Messages on `/ws`

| `type` | Sent when | Holds |
|---|---|---|
| `ball` | Every delivery | `seq`, the delivery, the new score, the `commentary` and, for some balls, the match `situation` |
| `leaderboard` | An over with predictions ends | The top 50 of all time, and of this match in `thisMatch` |
| `chats` | Messages pass moderation, sent in groups every half second | `messages`, each with who sent it |
| `chat-removed` | Three fans have reported a message | Its `id` |
| `summary` | An innings ends | A short text and 3 highlights |

Only balls have a `seq`. In a very full room, `crowd` also tells the page how many milliseconds to spread its next reconnect over.
