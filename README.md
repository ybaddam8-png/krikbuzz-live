Tap "3 highlights" under the summary on the Live tab. # Krikbuzz Live
Tap "3 highlights" under the summary on the Live tab. 
Tap "3 highlights" under the summary on the Live tab. A real-time cricket match centre. A simulator bowls a ball every 2.5 seconds, forever, in a match with id `demo`. The teams and players are invented.
Tap "3 highlights" under the summary on the Live tab. 
Tap "3 highlights" under the summary on the Live tab. ## Feature status
Tap "3 highlights" under the summary on the Live tab. 
Tap "3 highlights" under the summary on the Live tab. | Item | Status |
Tap "3 highlights" under the summary on the Live tab. |---|---|
Tap "3 highlights" under the summary on the Live tab. | M1 Auth and roles | Working |
Tap "3 highlights" under the summary on the Live tab. | M2 Live feed and scorecard | Working |
Tap "3 highlights" under the summary on the Live tab. | M3 WebSocket fan-out and replay | Working |
Tap "3 highlights" under the summary on the Live tab. | M4 Predictions and leaderboard | Working |
Tap "3 highlights" under the summary on the Live tab. | M5 Fan chat | Working |
Tap "3 highlights" under the summary on the Live tab. | M6 AI commentary and Ask the match | Working. Tried with the real Gemini key: Ask and moderation answer correctly, and AI commentary runs on the live site. Plain commentary takes over when Gemini is busy |
Tap "3 highlights" under the summary on the Live tab. | G2 Innings summary with 3 highlights | Working. The highlights are always worked out from the balls. The AI wording has only been tested with a stand-in AI |
Tap "3 highlights" under the summary on the Live tab. | M7 Mobile UI | Working: score, ball feed, scorecard, login, predictions, leaderboard, chat, Ask and innings summary |
Tap "3 highlights" under the summary on the Live tab. | G1 Hub on several servers | Working with Postgres `NOTIFY` in place of Redis, tested with two local servers |
Tap "3 highlights" under the summary on the Live tab. | Bonus: offline scorecard | Working. Open the site once, and it opens again with no connection, showing the last score you saw. It can be installed from the browser menu |
Tap "3 highlights" under the summary on the Live tab. | Bonus: voice Ask | Built with the browser's own speech recognition, so it needs Chrome, Edge or Safari. Those browsers may send the audio to Google, Microsoft or Apple. Tested with a stand-in microphone |
Tap "3 highlights" under the summary on the Live tab. 
Tap "3 highlights" under the summary on the Live tab. ## Test logins
Tap "3 highlights" under the summary on the Live tab. 
Tap "3 highlights" under the summary on the Live tab. | Role | Email | Password | Can do |
Tap "3 highlights" under the summary on the Live tab. |---|---|---|---|
Tap "3 highlights" under the summary on the Live tab. | Fan | `fan@krikbuzz.test` | `fan-demo-2026` | Predict, chat |
Tap "3 highlights" under the summary on the Live tab. | Admin | `demo-admin@krikbuzz.test` | `admin-demo-2026` | Everything a fan can, and `POST /api/matches/demo/simulate` |
Tap "3 highlights" under the summary on the Live tab. 
Tap "3 highlights" under the summary on the Live tab. These passwords are public on purpose. The owner's admin login is a different account, and its password is only in the server settings.
Tap "3 highlights" under the summary on the Live tab. 
Tap "3 highlights" under the summary on the Live tab. ## Run it locally
Tap "3 highlights" under the summary on the Live tab. 
Tap "3 highlights" under the summary on the Live tab. You need Node 22 and Postgres.
Tap "3 highlights" under the summary on the Live tab. 
Tap "3 highlights" under the summary on the Live tab. ```bash
Tap "3 highlights" under the summary on the Live tab. createdb krikbuzz
Tap "3 highlights" under the summary on the Live tab. cp .env.example .env   # then fill in the blank values
Tap "3 highlights" under the summary on the Live tab. npm install
Tap "3 highlights" under the summary on the Live tab. npm run dev            # the server, on port 8080
Tap "3 highlights" under the summary on the Live tab. npm run dev:web        # in a second terminal: the web client, on the address Vite prints
Tap "3 highlights" under the summary on the Live tab. ```
Tap "3 highlights" under the summary on the Live tab. 
Tap "3 highlights" under the summary on the Live tab. ## Test it
Tap "3 highlights" under the summary on the Live tab. 
Tap "3 highlights" under the summary on the Live tab. The tests wipe their database, so its name must contain `test`.
Tap "3 highlights" under the summary on the Live tab. 
Tap "3 highlights" under the summary on the Live tab. ```bash
Tap "3 highlights" under the summary on the Live tab. createdb krikbuzz_test
Tap "3 highlights" under the summary on the Live tab. TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5432/krikbuzz_test npm test
Tap "3 highlights" under the summary on the Live tab. ```
Tap "3 highlights" under the summary on the Live tab. 
Tap "3 highlights" under the summary on the Live tab. `npm run test:unit` runs the scoring and simulator tests without a database.
Tap "3 highlights" under the summary on the Live tab. 
Tap "3 highlights" under the summary on the Live tab. ## Load test
Tap "3 highlights" under the summary on the Live tab. 
Tap "3 highlights" under the summary on the Live tab. 50 fans connect, then 10 of them drop out for three balls and come back. It takes under a minute.
Tap "3 highlights" under the summary on the Live tab. 
Tap "3 highlights" under the summary on the Live tab. ```bash
Tap "3 highlights" under the summary on the Live tab. npm run load -- http://localhost:8080
Tap "3 highlights" under the summary on the Live tab. ```
Tap "3 highlights" under the summary on the Live tab. 
Tap "3 highlights" under the summary on the Live tab. ## Check the AI with a real key
Tap "3 highlights" under the summary on the Live tab. 
Tap "3 highlights" under the summary on the Live tab. This makes about 8 calls and shows which AI lines pass the fact checks.
Tap "3 highlights" under the summary on the Live tab. 
Tap "3 highlights" under the summary on the Live tab. ```bash
Tap "3 highlights" under the summary on the Live tab. GEMINI_API_KEY=your-key npx tsx scripts/check-ai.ts
Tap "3 highlights" under the summary on the Live tab. ```
Tap "3 highlights" under the summary on the Live tab. 
Tap "3 highlights" under the summary on the Live tab. ## Deploy to Azure
Tap "3 highlights" under the summary on the Live tab. 
Tap "3 highlights" under the summary on the Live tab. ```bash
Tap "3 highlights" under the summary on the Live tab. scripts/azure-setup.sh centralindia   # once; use a region your subscription allows
Tap "3 highlights" under the summary on the Live tab. scripts/azure-deploy.sh               # every time you want to ship
Tap "3 highlights" under the summary on the Live tab. ```
Tap "3 highlights" under the summary on the Live tab. 
Tap "3 highlights" under the summary on the Live tab. ## Choices the brief left open
Tap "3 highlights" under the summary on the Live tab. 
Tap "3 highlights" under the summary on the Live tab. - **Overs count from 0.** The ball shown as `4.3` has `over: 4`.
Tap "3 highlights" under the summary on the Live tab. - **`seq` never resets.** When a match ends, the next one starts with the same id and the next seq.
Tap "3 highlights" under the summary on the Live tab. - **Ball history covers the current match and the two before it** (`KEEP_ROUNDS`). `?since=0` returns every ball in that window.
Tap "3 highlights" under the summary on the Live tab. - **`POST /simulate` bowls one ball now.** The body can force a result, such as `{"outcome": "six"}`.
Tap "3 highlights" under the summary on the Live tab. - **Signup always creates a fan.** The admin login comes only from environment variables.
Tap "3 highlights" under the summary on the Live tab. 
Tap "3 highlights" under the summary on the Live tab. - **Fans can predict any over of the current match that has not started.** `predictionWindow` on `GET /api/matches/:id` gives the next one. An over starts with its first delivery, even a wide.
Tap "3 highlights" under the summary on the Live tab. - **"3 for the next one" means the bucket beside the right one, on either side.**
Tap "3 highlights" under the summary on the Live tab. - **A locked or repeated prediction returns 409**, with `code` set to `locked` or `duplicate`.
Tap "3 highlights" under the summary on the Live tab. - **An over cut short is scored on the runs it produced.** Guesses for overs that are never bowled earn 0.
Tap "3 highlights" under the summary on the Live tab. - **The leaderboard adds up every match played under the same id**, so points survive when the demo restarts.
Tap "3 highlights" under the summary on the Live tab. - **The chat limit counts blocked messages too**, so abuse cannot be used to flood the moderator.
Tap "3 highlights" under the summary on the Live tab. - **If the AI is down, chat stays open** with the word list alone. Commentary uses templates, and Ask uses keywords.
Tap "3 highlights" under the summary on the Live tab. - **Ask covers the current match only**, needs no login, and counts overs from 1 as fans do.
Tap "3 highlights" under the summary on the Live tab. - **`POST /ask` also returns `balls`**, the `seq` of every ball behind the answer, so a fan can check it. `answer` is as the brief asks.
Tap "3 highlights" under the summary on the Live tab. - **How other fans guessed is shown only for an over that has started**, so nobody can copy the crowd. `GET /api/matches/:id/predictions/split` takes no over number for that reason.
Tap "3 highlights" under the summary on the Live tab. - **`/ws` needs no login.** The score is public. Without `since`, a fan starts at the next ball.
Tap "3 highlights" under the summary on the Live tab. 
Tap "3 highlights" under the summary on the Live tab. ## Messages on `/ws`
Tap "3 highlights" under the summary on the Live tab. 
Tap "3 highlights" under the summary on the Live tab. | `type` | Sent when | Holds |
Tap "3 highlights" under the summary on the Live tab. |---|---|---|
Tap "3 highlights" under the summary on the Live tab. | `ball` | Every delivery | `seq`, the delivery, the new score and the commentary |
Tap "3 highlights" under the summary on the Live tab. | `leaderboard` | An over with predictions ends | The top 50 |
Tap "3 highlights" under the summary on the Live tab. | `chat` | A message passes moderation | The message and who sent it |
Tap "3 highlights" under the summary on the Live tab. | `summary` | An innings ends | A short text and 3 highlights |
Tap "3 highlights" under the summary on the Live tab. 
Tap "3 highlights" under the summary on the Live tab. Only balls have a `seq`.
Tap "3 highlights" under the summary on the Live tab. 
Tap "3 highlights" under the summary on the Live tab. ## AI usage log
Tap "3 highlights" under the summary on the Live tab. 
Tap "3 highlights" under the summary on the Live tab. | Date | Tool | Used for | How it was checked |
Tap "3 highlights" under the summary on the Live tab. |---|---|---|---|
Tap "3 highlights" under the summary on the Live tab. | 22 Dec | Claude Code | Scoring engine, simulator, storage, auth, tests, Azure scripts | Unit tests, a 200-match simulation, API tests on real Postgres, a kill-and-restart run |
Tap "3 highlights" under the summary on the Live tab. | 22 Dec | Claude Code | WebSocket hub, replay, load test | Tests that bowl during a replay and cut the database connection, a 50-client run. The first live run showed `NaN` delays, which exposed a gap in the feed during deploys |
Tap "3 highlights" under the summary on the Live tab. | 22 Dec | Claude Code | Predictions, locking, points, leaderboard | Tests that race predictions against the first ball of an over |
Tap "3 highlights" under the summary on the Live tab. | 22 Dec | Claude Code | Chat, moderation, commentary, Ask, innings summary | Tests with a stand-in AI that lies, fails and gets blocked. A probe of the real Gemini address showed the documented `mimeType` value was refused, so it was corrected |
Tap "3 highlights" under the summary on the Live tab. | Live | Gemini 3.5 Flash-Lite | Commentary, summaries, moderation, sorting Ask questions | Code checks every line against the ball data before a fan can see it |
Tap "3 highlights" under the summary on the Live tab. | 22 Dec | Claude Code | Live screen and scorecard | A phone-sized browser run: server killed, network cut, keyboard only, 320 to 768 px wide |
Tap "3 highlights" under the summary on the Live tab. | 22 Dec | Claude Code | Review of the Live screen: silent connection loss, a backup Gemini model, colour contrast | Paused the server so the connection went silent: before the fix the page never noticed, after it 10 seconds. axe scan in light and dark |
Tap "3 highlights" under the summary on the Live tab. | 22 Dec | Claude Code | Login, predictions and leaderboard screens | A test that the page opens the same over as the server on 300 balls. Two phone-sized browsers: guess on one, points appear on the other without a reload. axe scan, keyboard only |
Tap "3 highlights" under the summary on the Live tab. | 22 Dec | Claude Code | Chat, Ask and innings summary screens | Two phone-sized browsers: a message sent on one appears on the other. One went offline while the innings ended, and got the summary and the missed message on return. axe scan, keyboard only |
Tap "3 highlights" under the summary on the Live tab. | 22 Dec | Claude Code | Visual design of every screen, on a separate branch | Before and after screenshots of 43 screen states at four widths, light and dark. Then a second review against a real server: network cut, silent connection loss, two browsers, keyboard only, axe scan, and a check that only live balls animate |
Tap "3 highlights" under the summary on the Live tab. | 22 Dec | Claude Code | Theme switch, offline scorecard, voice Ask | Opened the site once, killed the server, opened it again. Published a new version and checked that the saved one was replaced. Voice with a stand-in recogniser, including a blocked microphone |
Tap "3 highlights" under the summary on the Live tab. | 22 Dec | Claude Code | Demo logins, "While you were away", the balls behind each answer, how fans guessed | Tests that the balls add up to the answer, and that guesses stay hidden until the over starts. Two browsers: five balls missed offline, and the card matched the stored data |
Tap "3 highlights" under the summary on the Live tab. | 22 Dec | Claude Code | On-strike marker, shorter innings summary, two columns on wide screens | A test that the marker matches the server on 2,000 balls. Browser checks at six widths from 320 to 1600 px |
