# Krikbuzz Live

A real-time cricket match centre. A simulator bowls a ball every 2.5 seconds, forever, in a match with id `demo`. The teams and players are invented.

## Feature status

| Item | Status |
|---|---|
| M1 Auth and roles | Working |
| M2 Live feed and scorecard | Working |
| M3 WebSocket fan-out and replay | Working |
| M4 Predictions and leaderboard | Not started |
| M5 Fan chat | Not started |
| M6 AI commentary and Ask the match | Not started |
| M7 Mobile UI | Not started |
| G1 Hub on several servers | Working with Postgres `NOTIFY` in place of Redis, tested with two local servers |

## Run it locally

You need Node 22 and Postgres.

```bash
createdb krikbuzz
cp .env.example .env   # then fill in the blank values
npm install
npm run dev
curl localhost:8080/api/matches
```

## Test it

The tests wipe their database, so its name must contain `test`.

```bash
createdb krikbuzz_test
TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5432/krikbuzz_test npm test
```

`npm run test:unit` runs the scoring and simulator tests without a database.

## Load test

50 fans connect, then 10 of them drop out for three balls and come back. It takes under a minute.

```bash
npm run load -- http://localhost:8080
```

## Deploy to Azure

```bash
scripts/azure-setup.sh centralindia   # once; use a region your subscription allows
scripts/azure-deploy.sh               # every time you want to ship
```

## Choices the brief left open

- **Overs count from 0.** The ball shown as `4.3` has `over: 4`.
- **`seq` never resets.** When a match ends, the next one starts with the same id and the next seq.
- **Ball history covers the current match and the two before it** (`KEEP_ROUNDS`). `?since=0` returns every ball in that window.
- **`POST /simulate` bowls one ball now.** The body can force a result, such as `{"outcome": "six"}`.
- **Signup always creates a fan.** The admin login comes only from environment variables.

- **`/ws` needs no login.** The score is public. Without `since`, a fan starts at the next ball.

## AI usage log

| Date | Tool | Used for | How it was checked |
|---|---|---|---|
| 22 Dec | Claude Code | Scoring engine, simulator, storage, auth, tests, Azure scripts | Unit tests, a 200-match simulation, API tests on real Postgres, a kill-and-restart run |
| 22 Dec | Claude Code | WebSocket hub, replay, load test | Tests that bowl during a replay and cut the database connection, a 50-client run. The first live run showed `NaN` delays, which exposed a gap in the feed during deploys |
