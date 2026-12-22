# Architecture

One Node process runs the API and the ball simulator. Postgres is the source of truth.

```mermaid
flowchart LR
  T[Ticker: one beat every 2.5 s] --> B[bowl]
  A[Admin: POST /simulate] --> B
  B -->|one transaction| P[(Postgres)]
  F[Fan] -->|REST| API[Express API] --> P
  P -->|NOTIFY: new ball| H[Hub on every server] -->|WebSocket| F
  P -->|missed balls| H
```

## How one ball is made

1. `src/ticker.ts` fires every 2.5 seconds.
2. `bowl()` in `src/matches.ts` opens a transaction and locks the match row.
3. `src/simulator.ts` invents a delivery, and `src/scoring.ts` works out the new score.
4. The ball and the new match state are saved together. If either fails, neither is saved.

The row lock means two callers can never take the same `seq`, and a crash can never leave a gap.

## How a returning fan gets missed balls

The code is `join()` in `src/hub.ts`. A phone reconnects to `/ws?matchId=demo&since=120`.

1. The fan joins the room at once, but live balls are held in a list.
2. Every saved ball after 120 is read from Postgres and sent in order.
3. The held balls are sent, skipping any the replay already covered.
4. The fan is now live.

Joining before reading is what makes this safe. If the server read first, a ball bowled between the read and the join would be lost.

## How a ball reaches every server

`bowl()` announces each ball with Postgres `NOTIFY`, inside the same transaction that saves it. Every server listens and sends the ball to its own fans. During a deploy, Azure runs the old and new servers together for a while, and only one of them bowls. Without this step, fans on the other server would see nothing until it took over.

If a server loses its listening connection, it reconnects and reads the balls it missed from Postgres.

## Data model

| Table | Holds |
|---|---|
| `users` | Email, scrypt password hash, role (`fan` or `admin`) |
| `matches` | One row per match, with the state needed to bowl the next ball |
| `balls` | One row per delivery. `event` is the exact message fans receive. Key: `(match_id, seq)` |
| `predictions` | One row per fan per over, enforced by a unique key. `points` is empty until the over ends |

## How predictions stay fair

Predicting and bowling both lock the match row. A prediction either gets in before the first ball of the over or sees that the over has started, and there is no moment in between. The points are saved in the same transaction as the ball that ends the over, so a crash cannot lose them or give them twice.

## Trade-offs

- **Postgres `NOTIFY` over Redis.** One less service to run and pay for, and a ball is announced only if it was saved. Redis would be the better choice at a much larger number of servers or messages.
- **State as JSON.** The match state is always read and written whole, so one JSON column is simpler than twelve columns. The cost is that Postgres does not check its shape.
- **One process.** It is simple to run and explain, but a restart pauses the feed for a moment. The ticker already uses a Postgres lock, so a second server could take over.
- **Role read from the database on every request.** This costs one quick query, and in return a role change applies immediately.
- **scrypt over bcrypt.** It ships with Node and runs off the main thread, so logins do not delay balls.
