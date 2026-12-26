# Architecture

One Node process runs the API and the ball simulator. Postgres is the source of truth.

```mermaid
flowchart LR
  T[Ticker: one beat every 2.7 s] --> B[bowl]
  A[Admin: next ball early] --> B
  B -->|one transaction| P[(Postgres)]
  F[Fan] -->|REST| API[Express API] --> P
  P -->|NOTIFY: new ball| H[Hub on every server] -->|WebSocket| F
  P -->|missed balls| H
```

## How one ball is made

1. `src/ticker.ts` keeps a beat of 2.7 seconds, and starts each ball half a second before it is due.
2. `bowl()` in `src/matches.ts` opens a transaction and locks the match row.
3. `src/simulator.ts` invents a delivery, and `src/scoring.ts` works out the new score.
4. The ball and the new match state are saved together. If either fails, neither is saved.
5. The transaction is committed when the ball is due, and only then do fans get it. A save that is slow by less than half a second is never seen as a late ball.

The row lock means two callers can never take the same `seq`, and a crash can never leave a gap.

## How a returning fan gets missed balls

The code is `join()` in `src/hub.ts`. A phone reconnects to `/ws?matchId=demo&since=120`.

**Usually from memory.** Each server keeps the last 600 balls, about 27 minutes. The fan joins the room and is sent every ball after 120 in one step of the program. Nothing in that step waits, so no new ball can slip in between.

**Otherwise from Postgres**, for a fan who was away longer, or when the server cannot hear new balls for a moment and its memory may be behind:

1. The fan joins the room at once, but live balls are held in a list.
2. Every saved ball after 120 is read from Postgres and sent in order.
3. The held balls are sent, skipping any the replay already covered.
4. The fan is now live.

Joining before reading is what makes this safe. If the server read first, a ball bowled between the read and the join would be lost.

## How a ball reaches every server

`bowl()` announces each ball with Postgres `NOTIFY`, inside the same transaction that saves it. Every server listens and sends the ball to its own fans. During a deploy, Azure runs the old and new servers together for a while, and only one of them bowls. Without this step, fans on the other server would see nothing until it took over.

With `REDIS_URL` set, the same events travel through Redis pub/sub in place of `NOTIFY` (`src/redis.ts`). Redis knows nothing about the database transaction, so the event is published only after the commit. If a server stops between the two, or Redis is away, the ball is still saved: each hub notices the gap in `seq` at the next ball, or when it reconnects, and reads the missed balls from Postgres.

If a server loses its listening connection, it reconnects and reads the balls it missed from Postgres.

## The web client

React, built by Vite and served by the same Node process. It keeps one thing: the list of balls in the current match. The score, the current over and the scorecard are all worked out from that list with the same `src/scoring.ts` the server uses, so the screen and the server cannot disagree.

If no ball arrives for 10 seconds, the client closes the connection itself and reconnects with its last `seq`. A phone that loses signal is often not told, so waiting for an error would leave the score frozen.

The page works out which over is open for guesses, so the buttons change the moment a ball arrives. That is only a convenience: the server checks again, under a lock, when the guess is sent.

Missed balls are replayed over the WebSocket. The **Test reconnect** button on the Live tab does this on purpose, and checks the `seq` numbers that come back. Missed chat messages, points and summaries are not: the page asks the API for the latest ones each time it reconnects.

**Blocked WebSockets.** Some office and college networks cut them off. If a socket closes without sending anything, the page fetches `GET /balls?since=` every 2.5 seconds instead, and keeps trying the socket. The server answers from the hub's memory, so a crowd of such phones reads nothing from the database. The chat and leaderboard are fetched every fourth time.

**Offline.** A service worker (`web/public/sw.js`) keeps a copy of the page, its scripts and its fonts. The page saves the balls of the current match in `localStorage`, and works the scorecard out from them as usual. The service worker never stores API answers, so an old score is always labelled "Offline" with its time, and cannot pass for a live one. The newest page is fetched first whenever there is a connection, so a deploy is not hidden behind an old copy.

The login token is kept in `localStorage`. It is simple and survives a reload, but a script injected into the page could read it. React escapes every name and message, and the page loads no outside scripts. A cookie that scripts cannot read would be safer, and would need protection against forged requests. A Content-Security-Policy header narrows the risk: the browser runs only scripts this server sends, plus the one inline theme script, allowed by its hash.

The failed-login limit is kept in memory, so with two servers each would count for itself.

**Win chance.** During a chase the page shows each side's chance. It is calculated, not guessed (`src/chance.ts`): the simulator bowls with fixed odds (`src/odds.ts`), so dynamic programming over balls left, wickets left and runs needed gives the exact answer in a few milliseconds. A test plays one finish 20,000 times with the real simulator and checks that the two agree. Projected score in the first innings is simply the current run rate carried to the last ball.

## Data model

| Table | Holds |
|---|---|
| `users` | Email, scrypt password hash, role (`fan` or `admin`) |
| `matches` | One row per match, with the state needed to bowl the next ball |
| `balls` | One row per delivery. `event` is the exact message fans receive. Key: `(match_id, seq)` |
| `predictions` | One row per fan per over, enforced by a unique key. `points` is empty until the over ends |
| `chat_messages` | Every message with a status: `pending`, `visible` or `blocked` |
| `commentary` | AI lines written ahead of time, each with the facts it was written for |
| `innings_summaries` | The summary and highlights of each finished innings |
| `chat_reports` | Which fan reported which message, once each |
| `push_subscriptions` | Browsers that asked for wicket alerts |
| `settings` | Values the server makes once, such as the key pair that signs alerts |

**Wicket alerts** use Web Push (`src/push.ts`). The server that bowled the wicket posts an encrypted message to each browser's push service, without holding up the next ball. The server only calls the push services of real browsers, so a fake subscription cannot make it call anything else, and dead subscriptions are deleted.

## The match never stops for good

On 24 December the live match stopped for 14 minutes while the site still answered. The ticker waited for each ball before setting its next timer, and nothing limited that wait. Now:

- Every database query has 8 seconds. A connection that died without a word is thrown away, and Postgres drops its half-done transaction and frees the match row.
- The ticker gives a ball four beats (about 11 seconds), then moves on. Whatever goes wrong, the next beat is always set, and never more than two beats ahead even if the server's clock is set back.
- A server that is refused the ticker's lock looks at the stored balls. If none came for two beats, it closes the connection of whoever holds the lock, and any that went silent while saving a ball, and takes over.
- **A deploy does not pause the match.** A server that has just started asks for the lock once, with a Postgres `NOTIFY`. The old server gives it up straight after its next ball, while it is still healthy, and the new one bowls the ball after that on the same beat. Before this, the new server had to wait for the old one to be gone, and on 25 December that took 14.7 seconds.
- **One short pause a day is left.** At about 2:40 PM IST, Azure's own upkeep can hold up the small free database for up to a minute. The page says that it is reconnecting, the match goes on by itself, and no ball is lost.

`test/api.test.ts` freezes a ball, a query, a leader and the clock, and expects the next ball each time. It also starts a second server beside the first and checks the time between every two balls. With two real servers, stopping or killing the old one left no gap at all. Freezing it without closing its connections, which is the worst case, left 7 to 9 seconds, or 17 if it froze while saving a ball.

## How predictions stay fair

Predicting and bowling both lock the match row. A prediction either gets in before the first ball of the over or sees that the over has started, and there is no moment in between. During the last over of a match the open over is the first of the next match, so guessing never closes. The points are saved in the same transaction as the ball that ends the over, so a crash cannot lose them or give them twice.

## Commentary that never delays a ball

A ball every 2.7 seconds is 32,000 a day, and the free AI tier is reported to allow about 500 calls. So the AI writes lines for up to 200 balls in one call, before they are bowled. It is asked again when fewer than 60 are left, which makes about 225 calls a day.

1. The simulator is seeded. The same seed and `seq` always give the same delivery, so the planner in `src/commentary.ts` can work out the next 200 balls. The seed never leaves the server.
2. `src/play.ts` also decides how each ball was bowled and hit: the length, the shot, the place and the fielder. It draws them after the score, from random numbers of its own, so they cannot change a result (`test/play.test.ts` proves it with a fingerprint of 1,500 balls taken before they existed).
3. Code says what happened, and the AI adds the colour. `src/voice.ts` holds about 400 lines written for this app, each true of one kind of ball, with one part of each marked for the AI: "Great shot, wrong place! Baig [does not have to move] at cover." For every ball code picks two lines that suit it and were not used lately, and the AI gives three other ways to say the marked part of each. One call covers up to 200 balls, with a sentence for any innings that ends among them. The rows carry numbers that are out of order (100, 647, 294), so the AI has to copy each one. With 0, 1, 2 it once skipped a row and counted on, and 80 lines each described the ball after their own.
4. Code puts the AI's words into the line and checks the whole of it. The names and the result are in the part that code wrote. The new words must fit the sentence around them: "halts their charge" cannot stand where "stay put" stood, and they may not say again what the line already says. A line with a digit, another player's name, or a claim such as "four", "yorker" or "past point" that the ball does not support is thrown away. Of the lines left, the one least like the last 150 is kept. If ten balls or more in a row have none, the reply went wrong, so those balls are asked for once more.
5. Each line is stored with the facts it describes. When the ball is bowled, the line is used only if the facts are the same. If a new version of the simulator changed the match, they differ, and the ball gets one of the written lines, chosen the same way. It is marked `template`.

Bowling only does a database lookup. If the AI is slow or down, fans see the written lines and the feed carries on.

This split between code and AI came out of trials with the real AI. Asked to write from the facts alone, it gave back a report ("a good length ball flicked for one"). Asked to say whole lines again, it changed too much and sounded stiff, or gave a third of them back unchanged. A few words at a time, with a good line around them, is what a small and free model does well.

## How the AI is stopped from inventing stats

- **Match rewind:** the page shows the same list of balls, cut at an earlier one. For Ask, the page sends that ball's `seq`, and the server rebuilds the match state by playing the earlier balls through the same scoring function. Nothing extra is stored.
- **Ask the match:** the AI only sorts the question into a fixed list of kinds (`src/meaning.ts`), and names the player, team or over asked about. Questions that code can read for certain, such as the everyday ones and the score after six overs, skip the AI. First the phrases fans use are put in plain words ("gone back to the hut" is out). Then the question must match a whole sentence that code knows (`src/read.ts`). Or it asks for the most, the least, or who has so many of something: `src/tally.ts` reads those word by word, and one word left over means it is a different question. Up to four questions in one message are all answered, or none is. If a question names one thing to count, such as sixes, and the AI names another, the AI's reading is dropped. Which part of the match is meant ("over 5", "this innings", "पिछले ओवर") is always read by code (`src/scope.ts`), never left to the AI, and an answer that cannot keep to it is refused. `answerFrom()` in `src/answer.ts` works out the answer from the stored balls. The AI writes no part of the answer, so it cannot make up a number. Anything outside the list is refused. Without the AI, keywords take over, and a question with a word they do not know is refused too. A refusal says which it was: the data does not hold that, or the question was not understood. Questions about one dismissal, pair, over or milestone are matched as whole sentences and answered in `src/details.ts`.
- **One fan cannot use up the AI:** each address gets 4 AI readings a minute and then keywords. Questions and commentary also leave the last 3 calls a minute of each model to chat checking. `test/questions.test.ts`, `test/details.test.ts` and `test/wider.test.ts` hold the questions, each with the answer or refusal it must get.
- **Commentary:** code writes the names and the result, and the AI only finds words for the rest. It may not write digits, and code checks its claims against the ball. A length, shot, place or fielder must be the one stored with that ball. Swing, spin, edges, spells and anything else the data does not hold are always rejected. So are true lines that are not worth reading: a stub such as "Cut away.", one that reads out the whole row, or a four, six or wicket that never says so.
- **Summaries:** code writes the score, the winner and the 3 highlights. The AI adds one sentence of praise for the top scorer, or for a bowler with three wickets or more. It is thrown away if it holds a number, in digits or in words, names anyone else, says when, how or who won, or gives the batter the bowler's job. So every figure that a fan reads is worked out by code.

## Chat

The rate limit counts and saves a message under a per-fan lock, so sending twelve at once still lets only five through. No lock is held while the AI thinks.

Moderation has layers, because no single one is enough:

1. **Rules** (`src/filter.ts`), instant and free. They undo common disguises (look-alike letters, digits for letters, stars, spacing, stretching) and match abuse in English, Hindi, Hinglish, Telugu and Tamil. They also stop links, email addresses and phone numbers.
2. **AI** for anything subtler. If the first Gemini model is slow, a second free one is asked too and the first answer counts. When both fail or are out of calls, a model on Groq, another company's free service, is asked (only if a Groq key is set). It never overrules a Gemini refusal. So a fan's message, a sign-up name or a question may be sent to Google, and in that case to Groq.
3. **When no AI can answer**, only messages made of known cheering words are posted and the rest are held. A safety check that fails must not let everything through, and the chat still works.
4. **People:** any fan can report a message, and 3 reports take it down for everyone.
5. **Repeat offenders:** 5 blocked messages in ten minutes means a 2-minute wait.

Sign-up names go through the same rules, with one allowance: "bc", "mc", "lund" and "randi" are also real initials and surnames, so they pass beside another name. The AI then judges the name as a name, not as a chat message.

Talk of self-harm is not treated as abuse: the fan is given India's free helpline, nothing is posted and the words are not kept. Fans are told that messages are checked with AI. Names are screened too, and may not pose as staff.

What this cannot promise: rules miss new slang and the AI can be wrong, which is why reporting exists.

## What breaks first at 100,000 fans

**The rush to connect breaks first, not the ball feed.** Picture 100,000 fans opening the page after a big wicket, or all returning after a deploy. Each one needs the match and then every ball so far. The answers are the same for everybody.

### Built for it

1. **Answers from memory.** Each server keeps one compressed match reply for half a second (`src/cache.ts`), and the latest 600 balls as ready-made messages (`src/hub.ts`). A crowd costs a few queries, not a few each. A fan whose missed balls are older than memory, or who returns while Postgres cannot be heard, is answered from the database.
2. **Chat in groups.** A room gets one message of new chat every half second, holding at most the newest 20. A message taken down while it waits is left out.
3. **A wider reconnect wait.** A room of more than 500 fans is told to spread its return over 2 ms per fan, up to 30 seconds. Smaller rooms reconnect in about a second, as before. This helps after a dropped connection or a restart, not on a first visit.
4. **A switch-off order** (`src/busy.ts`). When the server runs its own work 200 ms late on average over 5 seconds, chat pauses. At 400 ms the crowd split goes too, and at 800 ms Ask. The score is never switched off.

`npm run rush -- <url> 1000` has 1,000 fans arrive at once, each needing about 220 balls. Two runs before the change and two after, with the server, Postgres and the fans on one 4-core machine, on 24 Dec:

| | Before | After |
|---|---|---|
| Half the fans had the match after | 3.7 to 3.9 s | 1.2 to 1.3 s |
| The last fan had it after | 4.7 to 4.9 s | 1.9 to 2.1 s |
| Database transactions | 1,565 to 1,774 | 4 to 10 |
| Balls missing or repeated | none | none |

The live server has one core, so expect slower there.

### What breaks next

| What | Measured on the same kind of machine | At 100,000 fans |
|---|---|---|
| Sending one ball to everyone | 5,000 fans: slowest 74 ms, and at most 0.03 ms of processor time each | About 3 seconds of work every 2.7 seconds, so one server falls behind |
| Saving guesses | 1,600 a second | 63 seconds if everyone guesses at once |

Two limits also come from the hosting. Azure allows [about 50,000 WebSockets per Linux server](https://learn.microsoft.com/en-us/azure/azure-resource-manager/management/azure-subscription-service-limits), and the small database allows [35 connections](https://learn.microsoft.com/en-us/azure/postgresql/configure-maintain/concepts-limits). A busy server uses up to 12 (10 for requests, one that listens for balls and one for the ticker), so only two are sure to fit.

What I would do next, in this order:

1. **Run about ten servers.** That is 10,000 fans each, or roughly 0.3 seconds of sending per ball. The hub already works on several servers. The database would need a larger size to accept their connections.
2. **Save guesses in batches.** Each guess holds a shared lock on the match row, and the next ball waits for it. A flood of guesses would make a ball late. Collecting guesses for 50 ms and saving them in one statement means far fewer locks. The server would confirm a guess only after it is saved.
3. **Put the match reply on a CDN** for a second or two, so most first visits never reach a server.

## Trade-offs

- **Chat narrows when no AI can answer.** Only known cheering words are posted, so an outage cannot let abuse through. The cost is that harmless messages are held until an AI is back; the Groq backup makes that rarer.
- **Postgres `NOTIFY` by default, Redis when asked.** `NOTIFY` is one less service to run and pay for, and Postgres itself guarantees that only saved events go out. Redis is the better choice at a much larger number of servers or messages, so it can be switched on with one setting.
- **State as JSON.** The match state is always read and written whole, so one JSON column is simpler than twelve columns. The cost is that Postgres does not check its shape.
- **One process.** It is simple to run and explain. During a deploy the old and the new server overlap and hand over between two balls, but a plain restart pauses the feed until the app is up again.
- **Role read from the database on every request.** This costs one quick query, and in return a role change applies immediately.
- **scrypt over bcrypt.** It ships with Node and runs off the main thread, so logins do not delay balls. Only two passwords are worked on at once: Node's four worker threads also compress pages, and a rush of 300 sign-ups used to make every other page wait over 10 seconds (now 0.3).
