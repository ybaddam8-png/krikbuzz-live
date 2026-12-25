# Krikbuzz Live

A real-time cricket match centre. A simulator bowls a ball every 2.7 seconds, forever, in a match with id `demo`. The teams and players are invented.

## Feature status

| Item | Status |
|---|---|
| M1 Auth and roles | Working |
| M2 Live feed and scorecard | Working |
| M3 WebSocket fan-out and replay | Working |
| M4 Predictions and leaderboard | Working |
| M5 Fan chat | Working |
| M6 AI commentary and Ask the match | Working. Tried with the real Gemini key: Ask and moderation answer correctly, and AI commentary runs on the live site. Plain commentary takes over when Gemini is busy. With a Groq key, chat checks and Ask go to Groq when Gemini cannot answer |
| G2 Innings summary with 3 highlights | Working. Tap "3 highlights" under the summary on the Live tab. The highlights are always worked out from the balls. On the live site the AI writes the summary, and code checks every number and name in it |
| M7 Mobile UI | Working: score, ball feed, scorecard, login, predictions, leaderboard, chat, Ask and innings summary |
| G1 Hub on several servers | Working with Redis pub/sub when `REDIS_URL` is set, tested with two servers in CI. The live site has one server and uses Postgres `NOTIFY`, so it needs no Redis |
| Bonus: offline scorecard | Working. Open the site once, and it opens again with no connection, showing the last score you saw. It can be installed from the browser menu |
| Bonus: voice Ask | Built with the browser's own speech recognition, so it needs Chrome, Edge or Safari. Those browsers may send the audio to Google, Microsoft or Apple. Tried by hand with a real microphone |
| Match rewind | Drag the slider on the Live tab, or step a ball at a time. The score, win chance, scorecard and graphs show the match as it stood then, and Ask answers from only the balls up to that point. "Back to live" returns |
| Bonus: wicket push notifications | Tap "Wicket alerts" (the bell on a phone) on the Live tab. Uses Web Push, so alerts arrive with the app closed. On iPhone, add the app to the Home Screen first. An alert was received on a real phone on 23 Dec |
| Blocked WebSockets | The score still loads and moves, marked "Delayed", by fetching new balls over plain web requests |
| Match centre extras | Full scorecard (dismissals, strike rates, partnerships, fall of wickets), over-by-over view, run graphs, maiden overs, partnership and last wicket beside the score, batters and bowler at the end of each over, win chance, projected score, spoken commentary, the match situation after a ball, and fifties, hundreds, partnerships and five wickets called out |

## Proof for each item

GitHub runs every test below on each push, and then the load test and the browser check.

| Item | Where it is proven |
|---|---|
| M1 Auth and roles | [`test/api.test.ts`](test/api.test.ts): passwords, forged and expired tokens, only an admin can simulate. The match goes on when a connection, a server or the clock lets it down |
| M2 Live feed and scorecard | [`test/scoring.test.ts`](test/scoring.test.ts) and [`test/simulator.test.ts`](test/simulator.test.ts): the cricket rules, and 200 whole matches whose totals agree with their balls |
| M3 Fan-out and replay | [`test/hub.test.ts`](test/hub.test.ts): 50 fans, and nothing lost or repeated when balls are bowled during a replay. [30 minutes on the live site](evidence/live-run-2026-12-23T1836.json) |
| M4 Predictions and leaderboard | [`test/predictions.test.ts`](test/predictions.test.ts): locking at the first ball, scoring, two guesses sent together |
| M5 Fan chat | [`test/chat.test.ts`](test/chat.test.ts): abuse, the rate limit, reports, what happens when the AI is down |
| M6 Commentary and Ask | [`test/commentary.test.ts`](test/commentary.test.ts) refuses invented facts, [`test/play.test.ts`](test/play.test.ts) shows that how a ball is played never changes the score, [`test/questions.test.ts`](test/questions.test.ts) and [`test/ask.test.ts`](test/ask.test.ts) check what Ask answers and refuses |
| G2 Innings summary | [`test/commentary.test.ts`](test/commentary.test.ts) |
| M7 Mobile UI | [`scripts/browser-check.ts`](scripts/browser-check.ts): every screen at phone and laptop size, with an accessibility scan |
| G1 Several servers | [`test/redis.test.ts`](test/redis.test.ts) and [`test/hub.test.ts`](test/hub.test.ts) |
| Offline scorecard, voice Ask | Checked by hand: flight mode and a real microphone |
| Wicket notifications | [`test/push.test.ts`](test/push.test.ts), and an alert received on a real phone |

## Try it in two minutes

Open the live site on a phone or a laptop.

1. **Live** bowls a ball every 2.7 seconds. On a phone, open **Rewind or test reconnect** under the score. Drag **Rewind the match** back, then press **Back to live**.
2. Press **Test reconnect**. The screen cuts itself off for 11 seconds, rejoins with the last ball it had, and lists the balls that arrived, saying if any is missing or repeated.
3. **Play**: press **Try as a demo fan** and guess the runs of the next over. Points arrive when it ends.
4. **Chat**: send a cheer. Insults and threats are refused before anyone sees them.
5. **Ask**: try "How many fours in the last over?", "पिछले ओवर में कितने विकेट गिरे?" or "Compare the two innings". Then ask "Who is the top scorer?" followed by "What is his strike rate?". Every number is worked out from the stored balls.
6. **Scorecard**: the full card, every over, and the run graphs.

## Test logins

| Role | Email | Password | Can do |
|---|---|---|---|
| Fan | `fan@krikbuzz.test` | `fan-demo-2026` | Predict, chat |
| Admin | `demo-admin@krikbuzz.test` | `admin-demo-2026` | Everything a fan can, and bring the next ball early with `POST /api/matches/demo/simulate` |

These passwords are public on purpose. The owner's admin login is a different account, and its password is only in the server settings.

Or open the Play tab and press **Try as a demo fan**. Each press makes a new fan, so two people can guess the same over. All visitors together can make 60 every 10 minutes, and creating an account still works after that.

## Run it locally

You need Node 22 and Postgres.

```bash
createdb krikbuzz
cp .env.example .env   # then fill in the blank values
npm install
npm run dev            # the server, on port 8080
npm run dev:web        # in a second terminal: the web client, on the address Vite prints
```

## Test it

The tests wipe their database, so its name must contain `test`.

```bash
createdb krikbuzz_test
TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5432/krikbuzz_test npm test
```

The two-server Redis tests run when `TEST_REDIS_URL` is set (`redis://localhost:6379`), and are skipped otherwise.

`npm run test:unit` runs the scoring and simulator tests without a database.

With the server running, `npm run check:browser -- http://localhost:8080` opens every screen as a phone and as a laptop, and runs an accessibility scan on each. It needs a browser once: `npx playwright install chromium`. Run it against your own server, because it posts a chat message and makes a guess.

On every push, GitHub runs the tests, then the 50-fan load test and this browser check against the built server.

## Load test

50 fans connect, then 10 of them drop out for three balls and come back. It takes under a minute.

```bash
npm run load -- http://localhost:8080
```

`npm run live-run -- <url> 50 30` is the longer version: 50 fans stay for 30 minutes, 10 of them are cut off every minute, every ball is checked, and the raw results are written to `evidence/`.

`npm run rush -- <url> 1000` has 1,000 fans arrive together. [What breaks first at 100,000 fans](ARCHITECTURE.md#what-breaks-first-at-100000-fans) has the before and after.

**30 minutes against the live site, 23 Dec 2026** ([summary](evidence/live-run-2026-12-23T1836.json), [every ball](evidence/live-run-2026-12-23T1836.csv)): 50 fans, 669 balls, 33,450 deliveries, and 290 reconnections made on purpose. No ball was missing, repeated or out of order. For balls that arrived live, the delay from bowled to received was 138 ms in the middle, 182 ms for 99%, and 840 ms at the slowest, measured from a cloud machine with a 262 ms round trip to the server.

Results on 22 Dec 2026. In every run, no ball was missing, repeated or out of order, and all 10 returning fans caught up.

| Where | Fans | Median delay | 99% within | Slowest |
|---|---|---|---|---|
| **Live site on Azure** | 50 | 30 ms | 88 ms | 279 ms |
| Local, not the live site | 1,000 | 12 ms | 28 ms | 31 ms |
| Local, not the live site | 5,000 | 35 ms | 72 ms | 74 ms |

The local runs had the server, the database and the fans on one 4-core machine, so they leave out the internet. They show what the code can do, not what the live server can. `npm run load -- http://localhost:8080 1000` repeats the second row. [What breaks first at 100,000 fans](ARCHITECTURE.md#what-breaks-first-at-100000-fans) builds on them.

## Check the AI with a real key

This makes about 8 calls and shows which AI lines pass the fact checks.

```bash
GEMINI_API_KEY=your-key npx tsx scripts/check-ai.ts
```

Before a deploy that changes the commentary, `scripts/try-commentary.sh` makes one call, prints the lines a fan would read, and fails if they are poor.

## Deploy to Azure

```bash
scripts/azure-setup.sh centralindia   # once; use a region your subscription allows
scripts/azure-deploy.sh               # every time you want to ship
```

Optional, once: the backup AI. Make a free key at https://console.groq.com/keys (no card), then check it and hand it to the app. The key is asked for without being shown.

```bash
source .azure.env && read -rsp 'Groq key: ' GROQ_API_KEY && echo && export GROQ_API_KEY && npx tsx scripts/check-groq.ts
az webapp config appsettings set -g krikbuzz -n "$APP" --settings GROQ_API_KEY="$GROQ_API_KEY" --output none; unset GROQ_API_KEY
```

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
- **The leaderboard adds up every match played under the same id**, so points survive when the demo restarts The page opens on the match being played, which is `GET /leaderboard?match=current`.
- **The chat limit counts blocked messages too**, so abuse cannot be used to flood the moderator.
- **If the AI is down or no key is set, chat takes only simple cheers**, so nothing unchecked is posted. Commentary uses lines written by code, and Ask uses keywords.
- **The AI's commentary line is only about the ball.** The sentence after it, such as "The Hawks need 85 from 38 balls.", is worked out from the balls by `src/situation.ts` and sent as `situation`, so no figure in the feed comes from the AI.
- **Ask covers the current match**, plus who won the one before. It needs no login, and counts overs from 1 as fans do. "His" means the one player in the last question or its answer, and Ask says so when it cannot tell. "Sixes in the match" counts both innings, while an over with no innings named means the current one. When it cannot keep to the over, innings or bowler asked about, it refuses.
- **`POST /ask` also returns `balls`**, the `seq` of every ball behind the answer, so a fan can check it. `answer` is as the brief asks.
- **How other fans guessed is shown only for an over that has started**, so nobody can copy the crowd. `GET /api/matches/:id/predictions/split` takes no over number for that reason.
- **`/ws` needs no login.** The score is public. Without `since`, a fan starts at the next ball.

## Messages on `/ws`

| `type` | Sent when | Holds |
|---|---|---|
| `ball` | Every delivery | `seq`, the delivery, the new score, the `commentary` and, for some balls, the match `situation` |
| `leaderboard` | An over with predictions ends | The top 50 of all time, and of this match in `thisMatch` |
| `chat` | A message passes moderation | The message and who sent it |
| `summary` | An innings ends | A short text and 3 highlights |

Only balls have a `seq`.

## AI usage log

| Date | Tool | Used for | How it was checked |
|---|---|---|---|
| 22 Dec | Claude Code | Scoring engine, simulator, storage, auth, tests, Azure scripts | Unit tests, a 200-match simulation, API tests on real Postgres, a kill-and-restart run |
| 22 Dec | Claude Code | WebSocket hub, replay, load test | Tests that bowl during a replay and cut the database connection, a 50-client run. The first live run showed `NaN` delays, which exposed a gap in the feed during deploys |
| 22 Dec | Claude Code | Predictions, locking, points, leaderboard | Tests that race predictions against the first ball of an over |
| 22 Dec | Claude Code | Chat, moderation, commentary, Ask, innings summary | Tests with a stand-in AI that lies, fails and gets blocked. A probe of the real Gemini address showed the documented `mimeType` value was refused, so it was corrected |
| Live | Gemini 3.5 Flash-Lite | Commentary, summaries, moderation, sorting Ask questions | Code checks every line against the ball data before a fan can see it |
| Live, as a backup | gpt-oss-120b on Groq | Chat moderation and sorting Ask questions, only when Gemini cannot answer | The same checks as for Gemini |
| 22 Dec | Claude Code | Live screen and scorecard | A phone-sized browser run: server killed, network cut, keyboard only, 320 to 768 px wide |
| 22 Dec | Claude Code | Review of the Live screen: silent connection loss, a backup Gemini model, colour contrast | Paused the server so the connection went silent: before the fix the page never noticed, after it 10 seconds. axe scan in light and dark |
| 22 Dec | Claude Code | Login, predictions and leaderboard screens | A test that the page opens the same over as the server on 300 balls. Two phone-sized browsers: guess on one, points appear on the other without a reload. axe scan, keyboard only |
| 22 Dec | Claude Code | Chat, Ask and innings summary screens | Two phone-sized browsers: a message sent on one appears on the other. One went offline while the innings ended, and got the summary and the missed message on return. axe scan, keyboard only |
| 22 Dec | Claude Code | Visual design of every screen, on a separate branch | Before and after screenshots of 43 screen states at four widths, light and dark. Then a second review against a real server: network cut, silent connection loss, two browsers, keyboard only, axe scan, and a check that only live balls animate |
| 22 Dec | Claude Code | Theme switch, offline scorecard, voice Ask | Opened the site once, killed the server, opened it again. Published a new version and checked that the saved one was replaced. Voice with a stand-in recogniser, including a blocked microphone |
| 22 Dec | Claude Code | Demo logins, "While you were away", the balls behind each answer, how fans guessed | Tests that the balls add up to the answer, and that guesses stay hidden until the over starts. Two browsers: five balls missed offline, and the card matched the stored data |
| 22 Dec | Claude Code | On-strike marker, shorter innings summary, two columns on wide screens | A test that the marker matches the server on 2,000 balls. Browser checks at six widths from 320 to 1600 px |
| 22 Dec | Claude Code | Demo fan button, wickets and boundaries filter, load results, the 100,000 fans section | A test of the demo limit. Two browsers guessed the same over as two new fans. Local runs with 1,000 and 5,000 fans, and speed tests of page loads and guesses |
| 22 Dec | Claude Code | Fixed Ask questions the live site got wrong or refused, and stricter commentary checks | 25 judge-style questions to the live site, then a failing test for each problem |
| 23 Dec | Claude Code | A second model when the AI is slow, stricter commentary, no old scores on first load | A check of the live site found abuse getting through, invented shots and flashing scores. A failing test or browser run for each, then the fix |
| 23 Dec | Claude Code | Stricter Ask answers, runs so far against a guess, compression, browser and load tests in CI | 52 test questions, a browser run of a guess during its over, and the replay size before and after |
| 23 Dec | Claude Code | Instant blocking of threats and insults, failed-login limit, security headers, wickets 5% a ball, "runs needed" question | A failing test for each, including cricket talk that must still be allowed, then the load test and browser check on the built server |
| 23 Dec | Claude Code | Optional Redis pub/sub between servers | Tests with two hubs on real Redis: both get each ball, a rolled-back event is never sent, and a ball missed while Redis was cut off arrives on reconnect. Then two real server processes side by side |
| 23 Dec | Claude Code | Layered moderation: stronger rules, AI, a safe fallback, reports, cool-down, self-harm helpline | The old word list was attacked with about 120 disguised and multilingual messages, each became a test, along with cricket talk that must still pass. Two browsers for reporting |
| 23 Dec | Claude Code | Fuller scorecard, over-by-over view, run graphs | Unit tests for dismissals, fall of wickets and partnerships. Browser check with axe on each new view, screenshots at phone width, chart colours checked for colour blindness |
| 23 Dec | Claude Code | Win chance and projected score | A test that 20,000 simulated finishes agree with the calculation to within about 1 point |
| 23 Dec | Claude Code | Spoken commentary (the Listen button) | Browser run with a stand-in speech engine: live balls are spoken, replayed ones are not |
| 23 Dec | Claude Code | Wicket push notifications | Tests for who may be called, the saved subscriptions and dropping dead ones. A browser run delivered a test push to the service worker |
| 23 Dec | Claude Code | Match rewind | Tests that replaying the balls gives the same state the server had, and that Ask sees nothing later. A browser run at phone and laptop sizes |
| 23 Dec | Claude Code | Ask keeps to the over, innings or bowler named, in English, Hindi and Hinglish; the Test reconnect button | 29 questions to the live site showed 6 answered something else. About 110 tests on a two-innings match, with each number counted again from the balls. A browser run of the button |
| 23 Dec | Claude Code | A new look: an original drawing of a floodlit ground behind the score, white cards below, tabs at the bottom on phones | The browser check with axe, and screenshots of every tab at 320, 390, 1000 and 1440 px, light and dark, offline and unreachable |
| 24 Dec | Claude Code | Four fixes found by reading ten other entries: wrong or missing Ask answers, blocked WebSockets, one fan using up the AI, last match's winner and guessing during the last over. No code was copied | A failing test for each first. A browser run with the live connection blocked |
| 24 Dec | Claude Code | Compared each screen with cricket sites: follow-up and more Ask questions, partnership, last wicket, over ends, maidens, and blank chat messages refused | Failing tests for the Ask and chat faults first, then phone and laptop screenshots |
| 24 Dec | Claude Code | A second free AI service (Groq) behind Gemini, and the live score in the browser tab | Failing tests first, with a stand-in for both services |
| 24 Dec | Claude Code | A fan below the top 50 sees their own leaderboard row and rank | A test with 60 fans ahead of them, then the same in a browser at phone and laptop size |
| 24 Dec | Claude Code | For a big crowd: replies and replays from memory, chat in groups, a wider reconnect wait, a switch-off order | Tests for each, then 1,000 fans arriving at once before and after, the load test and the browser check |
| 24 Dec | Claude Code | The match recovers by itself. The live one had stopped for 14 minutes | A failing test for each way it could stop: a ball that never ends, a query with no answer, a stuck leader and a clock set back |
| 24 Dec | Claude Code | Commentary knows the length, shot, place and fielder of each ball and repeats itself less; twelve more kinds of question for Ask; a leaderboard for this match; a faster first screen | A fingerprint shows that no score changed. Each question fails first. Three Lighthouse runs of the phone page on a private copy, 100 each |
| 25 Dec | Claude Code | AI lines can no longer slip to the next ball, and a reply that goes wrong is asked for again | The live lines showed the slip: every one that got through was also true of the ball after it. Failing tests first |
| 25 Dec | Claude Code | Less clutter on a phone: the balls start on the first screen, and rewind and Test reconnect share one line | Every tab at 320, 360 and 390 px, light and dark, in both innings, at an innings break and in a new match. The browser check now fails if the feed starts below the first screen |
| 25 Dec | Claude Code | Ask: one player's figures and the last wicket are read by code, a wrong AI reading is overruled, and a failed one is not kept | The live site gave "What is his strike rate?" the wrong player. Failing tests first, with a stand-in AI that gives those wrong readings |
| 25 Dec | Claude Code | Ask knows the common spellings of its players' names (Sheikh, Gowda, Verma), as voice typing writes them, and refuses real cricketers who share a name | 29 spellings in four questions each, without the AI. Eight real names with a stand-in AI that names our player |
| 25 Dec | Claude Code | A deploy no longer pauses the match: the new server asks for the ticker's lock and the old one hands it over between two balls | The last deploy paused the live match for 14.7 s. Tests on the time between balls, then two real servers with the old one stopped, killed and frozen |
| 25 Dec | Claude Code | Ask reads "Tambe wickets" as that player's figures, not the team's lost wickets | Seen live. Failing tests first, in English and Hinglish |
| 25 Dec | Claude Code | Commentary changes its subject and its length from ball to ball, and refuses "oversteps" or "outside off" on a wide | Checked against 299 live AI lines: it refuses the three false ones and keeps the other 296. I could not try the prompt on the real AI, and it was a mistake: see the next row |
| 25 Dec | Claude Code | Commentary: worked examples in the prompt, no more stubs, and a check with the real AI before a deploy | On the live site the prompt above gave "Brief ball." and "Pointwards.", because the AI took the note "short" for the length of the ball. The code now refuses 21 of those 30 lines, and the stubs are in the tests |
| 25 Dec | Claude Code | Ask: a fielder's catches, the openers, who caught a wicket, most balls faced, singles, free hits, typing slips and everyday Telugu | 66 questions asked of the live site gave the list. Failing tests first, then about 60 look-alike questions, which found seven more wrong answers |
| 25 Dec | Claude Code | Win chance never says 0% or 100% while the match is alive, and older chat messages show their day | A test with a nearly lost and a nearly won chase, and a look at both screens |
| 25 Dec | Claude Code | A half-hourly check on GitHub that the live match is still moving | Ran the same script against the live site, and against an address that does not answer |
| 25 Dec | Claude Code | Commentary tells the match situation: after the ball, code adds the runs needed, the batter's score, the partnership or the wicket's figures, and marks fifties and five wickets. New plain lines for when there is no AI line, and longer sentences asked of the AI | [`test/situation.test.ts`](test/situation.test.ts) compares every figure over 30 whole matches with the scorecard, and checks that a rewound match says nothing about later. The new prompt has to pass `scripts/try-commentary.sh` before it is deployed |
| 25 Dec | Claude Code | Ask reads past small talk and typing slips, counts one player's runs in some overs, and an unfinished powerplay | [`test/ask-scale.test.ts`](test/ask-scale.test.ts) puts over 20,000 questions about 20 random matches and compares each answer with a separate count. Larger runs of 122,000 and 105,000 questions found the faults first |
| 25 Dec | Claude Code | Ask compares two named players, counts the overs a bowler has left, understands "kaun jeet raha hai" and "what's going on", and says when a famous player is not in the match. Groq is asked after 3.5 seconds of silence from Gemini, not 7, for questions and for chat checks | A strict judge's list from 81 questions to the live site. A failing test first for each, then both large runs again |
| 25 Dec | Claude Code | The new commentary prompt failed two trials on the real AI, so it was not deployed: first 73% of the lines opened with a player's name, then they shrank to stubs. Now the AI retells a plain sentence written by code, because it copies the style of what it is given: from a row of facts it wrote "a good length ball flicked for one". Wording of a report is refused | Seven ways of asking, side by side on the same 200 balls. The one with the best scores read badly, so the lines were read and not only counted. The new check refuses 32 of 38 lines of that kind and keeps 56 of 65 from the version chosen, which was then set beside its balls |
| 25 Dec | Claude Code | The open tab is kept in the address: Back on a phone returns to Live instead of leaving the site, a refresh stays on the tab, and a tab can be shared as a link | [`scripts/browser-check.ts`](scripts/browser-check.ts) presses Back, Forward and refresh on a phone and a laptop. It failed first |
| 25 Dec | Claude Code | Ask says who is batting with their figures, how long since the last boundary, and what happened between a batter and a bowler set against each other. Commentary opens less often with the same word, and stiff wording is refused | 289 checks and 103 real questions on the live site gave the list. Failing tests first, then the large question runs before and after the change: no answer got worse |
| 25 Dec | Claude Code | The match situation is part of the feed for every client, and fours, sixes and wickets always name the batter. A prompt that asked for three lengths failed its trial on the real AI, so it never went live | Failing tests first, then the new rules on 352 live lines. The trial: captions such as "Baig blocks to mid-on, Tambe fields." |
| 25 Dec | Claude Code | The AI now rewords lines written for this app instead of writing from the facts, and those lines are the fallback too. Three balls in four also say what they mean for the match | Every written line on 3,000 balls against the same checks as the AI's. A trial with the real AI showed that the lines it changed most read like a report, so code now takes only those that keep two words in three. Told to leave the other words alone, the AI gave most lines back unchanged, so four instructions were tried side by side and the most natural one was kept. Every figure against a separate scorecard over 30 matches |
