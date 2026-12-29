# Server Room

**The office servers are melting down. Talk fast, or lose.**

A real-time team game for work breaks and team events. No app, no sign-up: open the link on your phone and play.

**[Play it live](https://serverroom-production.up.railway.app)**

## How to play
1. One person creates a game and shares the code.
2. Everyone else joins from their own phone. The host presses **Start**.
3. You get a task to shout, such as "Reboot Router", and four buttons of your own.
4. The button for your task may be on a teammate's phone, so call it out and listen.
5. Correct press: +1 point. Wrong press: -1 point and your team loses a life.

Each round is 60 seconds, and each team has 3 lives.

## From a small team to the whole office
| Players | Format |
|---|---|
| 2-3 | One team, playing for a high score |
| 4-10 | Two teams competing |
| 11+ | More teams, about 5 players each |

Teams are reshuffled every round, so people play with new colleagues. Your team's score is added to your personal total, and the leaderboard shows the top 10.

## Design choices
- **Talking is the game.** Inspired by the style of Spaceteam: nobody can win silently.
- **Zero setup.** A browser and a short code are enough for a short break.
- **The server is the referee.** It owns the timer and the score, so all phones agree.
- **Built for real phones.** Refreshing brings you back as the same player, and if the host drops for 30 seconds, someone else takes over.

## Architecture
```mermaid
flowchart LR
  P["Phones (browser)"] <-->|Socket.IO| S["Node.js server"]
  S <--> R[("Redis: live rooms, presence, locks")]
  S --> M[("MongoDB: round results")]
```

- One Socket.IO server at `/connect/socket`, with a `/serverroom` namespace
- Each player gets the full room state, and every request is acknowledged and rate-limited
- Redis updates use compare-and-set, so two servers cannot overwrite each other
- The Redis adapter delivers messages across server instances
- Without Redis, the app falls back to memory

## Project structure
| File | Purpose |
|---|---|
| `server.ts` | Game rules, joining, sockets, game clock |
| `store.ts` | Room storage |
| `redis.ts` | Redis connection and locks |
| `relay-realtime.service.ts` | Redis adapter |
| `relay-store.ts` | Presence and results |
| `connect-realtime.service.ts` | Socket.IO setup |
| `public/index.html` | Phone screen |

## Run locally
```bash
npm install
npm start
```
Then open `http://localhost:3000`.

| Variable | Purpose |
|---|---|
| `SECRET` | Signs player tickets and sessions |
| `REDIS_URL` | Optional |
| `MONGO_URL` | Optional |
