# Testing

GitHub runs every test below on each push, then the 50-fan load test against the built server, and the browser check in the engines of Chrome, Firefox and Safari.

## Proof for each item

| Item | Where it is proven |
|---|---|
| The brief's required contract | [`test/contract.test.ts`](../test/contract.test.ts): one test for each line of it, and `docs/openapi.yaml` against the routes of the server |
| M1 Auth and roles | [`test/api.test.ts`](../test/api.test.ts): passwords, forged and expired tokens, only an admin can simulate. The match goes on when a connection, a server or the clock lets it down. [`test/auth.test.ts`](../test/auth.test.ts): a rush of sign-ups does not hold up other fans |
| M2 Live feed and scorecard | [`test/scoring.test.ts`](../test/scoring.test.ts) and [`test/simulator.test.ts`](../test/simulator.test.ts): the cricket rules, and 200 whole matches whose totals agree with their balls |
| M3 Fan-out and replay | [`test/hub.test.ts`](../test/hub.test.ts): 50 fans, and nothing lost or repeated when balls are bowled during a replay. [30 minutes on the live site](../evidence/live-run-2026-12-23T1836.json) |
| M4 Predictions and leaderboard | [`test/predictions.test.ts`](../test/predictions.test.ts): locking at the first ball, scoring, two guesses sent together |
| M5 Fan chat | [`test/chat.test.ts`](../test/chat.test.ts): abuse, the rate limit, reports, what happens when the AI is down |
| M6 Commentary and Ask | [`test/commentary.test.ts`](../test/commentary.test.ts) refuses invented facts, [`test/play.test.ts`](../test/play.test.ts) shows that how a ball is played never changes the score, [`test/questions.test.ts`](../test/questions.test.ts), [`test/wider.test.ts`](../test/wider.test.ts) and [`test/ask.test.ts`](../test/ask.test.ts) check what Ask answers and refuses, and count the numbers a second way |
| G2 Innings summary | [`test/commentary.test.ts`](../test/commentary.test.ts) |
| M7 Mobile UI | [`scripts/browser-check.ts`](../scripts/browser-check.ts): every screen at phone and laptop size, in three browser engines, with an accessibility scan. A panel that breaks leaves the score standing. [`test/page-api.test.ts`](../test/page-api.test.ts): half an answer is not taken for an empty one |
| G1 Several servers | [`test/redis.test.ts`](../test/redis.test.ts) and [`test/hub.test.ts`](../test/hub.test.ts) |
| Offline scorecard, voice Ask | Checked by hand: flight mode and a real microphone |
| Wicket notifications | [`test/push.test.ts`](../test/push.test.ts), and an alert received on a real phone |

## Run the tests

The tests wipe their database, so its name must contain `test`. This makes one in the database container [from the README](../README.md#run-it-locally).

```bash
docker exec krikbuzz-db createdb -U postgres krikbuzz_test
TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5432/krikbuzz_test npm test
```

The two-server Redis tests run when `TEST_REDIS_URL` is set (`redis://localhost:6379`), and are skipped otherwise.

`npm run test:unit` runs the scoring and simulator tests without a database.

With the server running, `npm run check:browser -- http://localhost:8080` opens every screen as a phone and as a laptop, and runs an accessibility scan on each. It needs a browser once: `npx playwright install chromium`. For another engine, install `firefox` or `webkit` (Safari's) and add that name at the end. In `webkit` it runs without the offline mode, because Playwright loses the page there once a service worker starts. Run it against your own server, because it posts a chat message and makes a guess.

## Load test

50 fans connect, then 10 of them drop out for three balls and come back. It takes under a minute.

```bash
npm run load -- http://localhost:8080
```

`npm run live-run -- <url> 50 30` is the longer version: 50 fans stay for 30 minutes, 10 of them are cut off every minute, every ball is checked, and the raw results are written to `evidence/`.

`npm run rush -- <url> 1000` has 1,000 fans arrive together. [What breaks first at 100,000 fans](../ARCHITECTURE.md#what-breaks-first-at-100000-fans) has the before and after.

**30 minutes against the live site, 23 Dec 2026** ([summary](../evidence/live-run-2026-12-23T1836.json), [every ball](../evidence/live-run-2026-12-23T1836.csv)): 50 fans, 669 balls, 33,450 deliveries, and 290 reconnections made on purpose. No ball was missing, repeated or out of order. For balls that arrived live, the delay from bowled to received was 138 ms in the middle, 182 ms for 99%, and 840 ms at the slowest, measured from a cloud machine with a 262 ms round trip to the server.

Results on 22 Dec 2026. In every run, no ball was missing, repeated or out of order, and all 10 returning fans caught up.

| Where | Fans | Median delay | 99% within | Slowest |
|---|---|---|---|---|
| **Live site on Azure** | 50 | 30 ms | 88 ms | 279 ms |
| Local, not the live site | 1,000 | 12 ms | 28 ms | 31 ms |
| Local, not the live site | 5,000 | 35 ms | 72 ms | 74 ms |

The local runs had the server, the database and the fans on one 4-core machine, so they leave out the internet. They show what the code can do, not what the live server can. `npm run load -- http://localhost:8080 1000` repeats the second row. [What breaks first at 100,000 fans](../ARCHITECTURE.md#what-breaks-first-at-100000-fans) builds on them.

## Check the AI with a real key

This makes about 8 calls and shows which AI lines pass the fact checks.

```bash
GEMINI_API_KEY=your-key npx tsx scripts/check-ai.ts
```

Before a deploy that changes the commentary, `scripts/try-commentary.sh` makes one call, prints the lines a fan would read, and fails if they are poor.
