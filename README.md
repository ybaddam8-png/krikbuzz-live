# Krikbuzz Live

A live cricket match centre for the phone. A simulated match bowls a ball every 2.7 seconds, day and night, and every fan sees it within a second, with commentary, guesses, chat and answers from the match itself.

**Live: [krikbuzz-live-67639f.azurewebsites.net](https://krikbuzz-live-67639f.azurewebsites.net)**. Nobody needs a login to watch.

<p>
  <img src="docs/phone.gif" width="230" alt="On a phone: balls arrive, the screen is cut off on purpose and every missed ball comes back, a fan guesses the next over and asks for the top scorer">
  <img src="docs/laptop.jpg" width="580" alt="On a laptop: the score, the chase and the win chance over a stadium, with a guess and the chat beside the balls">
</p>

[![CI](https://github.com/ybaddam8-png/krikbuzz-live/actions/workflows/ci.yml/badge.svg)](https://github.com/ybaddam8-png/krikbuzz-live/actions/workflows/ci.yml)

[Architecture](ARCHITECTURE.md) · [API](docs/API.md) · [Testing](docs/TESTING.md) · [Deploy](docs/DEPLOY.md) · [AI usage log](docs/AI-USAGE.md)

## Try it in two minutes

1. **Live** shows the score and every ball. Press **Test reconnect**: the screen cuts itself off for 11 seconds, comes back with the last ball it had, and says whether any ball is missing or repeated. (On a phone, open **Rewind or test reconnect** first.)
2. **Play**: press **Try as a demo fan**, then guess the runs of the next over. Points arrive when it ends.
3. **Chat**: send a cheer. Insults and threats are refused before anyone sees them.
4. **Ask**: "Who is the top scorer?", then "What is his strike rate?", or "पिछले ओवर में कितने विकेट गिरे?". Every number is counted from the stored balls.
5. **Rewind the match** with the slider on the Live tab. The score, the card and Ask go back to that ball.

## Test logins

| Role | Email | Password |
|---|---|---|
| Fan | `fan@krikbuzz.test` | `fan-demo-2026` |
| Admin | `demo-admin@krikbuzz.test` | `admin-demo-2026` |

These are public on purpose. The admin can bring the next ball early, and nobody can choose what it is (this needs `jq`):

```bash
SITE=https://krikbuzz-live-67639f.azurewebsites.net
TOKEN=$(curl -s $SITE/api/auth/login -H 'content-type: application/json' \
  -d '{"email":"demo-admin@krikbuzz.test","password":"admin-demo-2026"}' | jq -r .token)
curl -s -X POST $SITE/api/matches/demo/simulate -H "authorization: Bearer $TOKEN" | jq '.ball | {seq, commentary, score}'
```

## Feature status

Everything here works on the live site, which needs only one server (G1 is proven in the tests). [More on each proof](docs/TESTING.md#proof-for-each-item).

| Item | How it works | Code | Proof |
|---|---|---|---|
| M1 Auth and roles | scrypt passwords, a signed token, the role read from the database on every request | [auth](src/auth.ts) | [api](test/api.test.ts), [auth](test/auth.test.ts) |
| M2 Live feed | Every delivery stored with its `seq`. The full scorecard is worked out from the balls | [scoring](src/scoring.ts), [matches](src/matches.ts) | [scoring](test/scoring.test.ts), [simulator](test/simulator.test.ts) |
| M3 Realtime | A returning fan joins first, then gets the missed balls, then the live ones. 30 minutes with 50 fans and 290 reconnects: none lost, none twice | [hub](src/hub.ts) | [hub](test/hub.test.ts), [30 minutes live](evidence/live-run-2026-12-23T1836.json) |
| M4 Predictions | The guess and the ball lock the same row, so nobody gets in after the over starts | [predictions](src/predictions.ts) | [predictions](test/predictions.test.ts) |
| M5 Fan chat | Rules first, then AI, then reports by fans. Abuse gets a 422 | [chat](src/chat.ts), [filter](src/filter.ts) | [chat](test/chat.test.ts) |
| M6 Commentary | Every line starts from the ball data. The AI words part of it afresh, and code checks the whole line against the ball. A ball never waits for the AI: with no true line in time, a written one is shown. **AI** marks the lines the AI had a part in | [commentary](src/commentary.ts), [voice](src/voice.ts) | [commentary](test/commentary.test.ts) |
| M6 Ask the match | The AI only sorts the question. Code counts the answer, and refuses what the balls do not hold | [ask](src/ask.ts), [read](src/read.ts), [answer](src/answer.ts) | [questions](test/questions.test.ts), [more kinds](test/wider.test.ts), [20,000 more](test/ask-scale.test.ts) |
| M7 Mobile UI | Loading, empty, offline and error states, keyboard and screen reader, light and dark | [web/src](web/src) | [every screen in 3 browsers](scripts/browser-check.ts) |
| G1 Several servers | Redis pub/sub when `REDIS_URL` is set, tested with two servers | [redis](src/redis.ts) | [redis](test/redis.test.ts) |
| G2 Innings summary | The score and three highlights worked out from the balls, and a sentence by the AI about the best players | [commentary](src/commentary.ts) | [commentary](test/commentary.test.ts) |
| Bonus | Wicket notifications, an offline scorecard you can install, and voice Ask | [push](src/push.ts), [offline](web/public/sw.js), [voice](web/src/useVoice.ts) | [push](test/push.test.ts), a real phone |
| Extras | Match rewind, win chance, run graphs, partnerships, spoken commentary, "While you were away" | [chance](src/chance.ts), [feed](web/src/feed.ts) | [chance](test/chance.test.ts), [feed](test/feed.test.ts) |

## Run it locally

You need Node 22 and Docker. Docker is only for the database.

```bash
docker run -d --name krikbuzz-db -p 5432:5432 -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=krikbuzz postgres:16
# copy the settings, with a new random secret and admin password
sed "s/^JWT_SECRET=$/&$(openssl rand -hex 32)/; s/^ADMIN_PASSWORD=$/&$(openssl rand -hex 12)/" .env.example > .env
npm install
npm run build
node --env-file=.env dist/index.js
```

Your own copy is now on http://localhost:8080, with the test logins above. With a Postgres of your own, leave out the first line, make an empty database and put its address in `.env`.

No AI key is needed: without one, commentary uses the written lines, chat takes only simple cheers, and Ask answers what code can read by itself. A free Gemini key goes in `.env` as `GEMINI_API_KEY`.

To change the code, run `npm run dev` for the server and `npm run dev:web` in a second terminal for the web client. Both reload when you save.

```bash
docker exec krikbuzz-db createdb -U postgres krikbuzz_test
TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5432/krikbuzz_test npm test
```

Every push also runs a 50-fan load test, and goes through every screen in the engines of Chrome, Firefox and Safari with an accessibility scan. [All the checks](docs/TESTING.md).

## AI usage log

| Used for | AI | How it was checked |
|---|---|---|
| Writing the code, 22 to 26 December | Claude Code | Tests for the faults found, then every test, a load test and a browser check on each push. [Each step, by date](docs/AI-USAGE.md) |
| Commentary and innings summaries | Gemini 3.5 Flash-Lite | Code compares every line with the stored ball before a fan can see it |
| Chat moderation | Gemini, then gpt-oss-120b on Groq | After about 120 attacks in five languages, which are now tests |
| Sorting Ask questions | Gemini, then gpt-oss-120b on Groq | The AI writes no part of the answer. The code that counts is tested on over 20,000 questions about 20 matches, each counted twice |

## Known limits

- The teams, players and matches are invented, so there is no real-world score here.
- One small server carries the live site. [What breaks first at 100,000 fans](ARCHITECTURE.md#what-breaks-first-at-100000-fans) has the numbers.
- The AI is on a free plan. When its calls run out, chat takes only simple cheers until it is back.
- Voice Ask needs Chrome, Edge or Safari. Wicket alerts on an iPhone need the app on the Home Screen.
