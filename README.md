# Server Room

Live: https://serverroom-production.up.railway.app (branch: requirements)

| Requirement | File |
|---|---|
| Single Socket.IO server on /connect/socket, WebSocket + polling | connect-realtime.service.ts |
| Game namespace, ticket or session auth, player and table rooms | server.ts |
| Full room:state, ack format, per-socket rate limit | server.ts |
| 500 ms tick: round clock and host presence | server.ts |
| Optional Redis with memory fallback, locks | redis.ts |
| Room JSON with TTL, compare-and-set Lua | store.ts |
| Redis adapter | relay-realtime.service.ts |
| Presence in Redis, results in Mongo, "once" key | relay-store.ts |

## Run locally
npm install
npm start

## Environment variables
SECRET, REDIS_URL (optional), MONGO_URL (optional)

## Limitations
- Org is fixed as "demo" in the room key.
- App session is a signed cookie set on join, not a login system.
- Redis adapter tested with 2 replicas (6 bot players, WebSocket). Long-polling across replicas (no sticky sessions) and blue/green deploys are not tested.
