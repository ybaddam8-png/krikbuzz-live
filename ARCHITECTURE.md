# Architecture

One Node process runs the API and the ball simulator. Postgres is the source of truth.

```mermaid
flowchart LR
  T[Ticker: one beat every 2.5 s] --> B[bowl]
  A[Admin: POST /simulate] --> B
  B -->|one transaction| P[(Postgres)]
  F[Fan] -->|REST| API[Express API] --> P
```

## How one ball is made

1. `src/ticker.ts` fires every 2.5 seconds.
2. `bowl()` in `src/matches.ts` opens a transaction and locks the match row.
3. `src/simulator.ts` invents a delivery, and `src/scoring.ts` works out the new score.
4. The ball and the new match state are saved together. If either fails, neither is saved.

The row lock means two callers can never take the same `seq`, and a crash can never leave a gap.

## Data model

| Table | Holds |
|---|---|
| `users` | Email, scrypt password hash, role (`fan` or `admin`) |
| `matches` | One row per match, with the state needed to bowl the next ball |
| `balls` | One row per delivery. `event` is the exact message fans receive. Key: `(match_id, seq)` |

## Trade-offs

- **State as JSON.** The match state is always read and written whole, so one JSON column is simpler than twelve columns. The cost is that Postgres does not check its shape.
- **One process.** It is simple to run and explain, but a restart pauses the feed for a moment. The ticker already uses a Postgres lock, so a second server could take over.
- **Role read from the database on every request.** This costs one quick query, and in return a role change applies immediately.
- **scrypt over bcrypt.** It ships with Node and runs off the main thread, so logins do not delay balls.
