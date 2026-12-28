# Concurrent Match Viewing Investigation

Status: local code changes implemented on 2026-12-28. Production service was not changed or load-tested from this workspace.

## Evidence from the supplied production logs

- `GET /api/matches/demo/balls?since=0` took 6.77 seconds; a health request took 8.20 seconds.
- WebSocket replay and catch-up timed out waiting for a pool connection (`connection limit: 9`, `pool timeout: 10s`).
- Two sessions were evicted for replay-buffer overflow while database work was delayed.
- `recordDelivery`'s interactive transaction expired. Its error reports 9.801 seconds elapsed against Prisma's 5-second transaction timeout.
- PostgreSQL logged SSL EOF / connection reset from the application. These messages show clients closed connections; they do not identify whether Render restarted the process or the client timed out first.

## Root causes found

1. `backend/src/modules/realtime/ws-hub.ts` performed a match existence query per socket and then replayed through `getMatchBallsSince`, which repeated a match query and fetched every delivery after the cursor. The `replayBatchSize` check ran after that unbounded query.
2. `startCatchup` ran every 500 ms per active room without an in-flight guard. While replay was waiting, the room could fetch and buffer the same persisted ball repeatedly; `liveBuffer` had no per-sequence deduplication. This explains the two `ws_buffer_overflow_evicted` entries in the backend log.
3. `frontend/src/components/BallFeed.tsx` requested all deliveries from `since=0`, and the WebSocket also replayed from `since=0`. `ChatPanel` opened another match WebSocket while mounted.
4. `recordDelivery` held a match row lock while loading both teams' players and innings/stats from every edition, querying current-over deliveries, writing scorecard state and settling prediction rows. The continuously seeded demo accumulates editions, so the read set grew over time.
5. Simulator ticks are guarded against overlap inside one process (`inFlight`), and the Redis lease coordinates processes. Pool starvation, not overlapping local tick bodies, is the better-supported immediate cause of simulator failures in the supplied logs.

## Changes made

- Added a WebSocket-only replay query with a maximum page size of 200; the public `since` endpoint retains its all-results behavior. Added optional `edition` filtering for the frontend's initial ball trajectory.
- Coalesced same-match existence checks for concurrent socket joins for five seconds.
- Serialized catch-up per match room and deduplicated queued ball sequences during replay, preventing repeated polling from filling buffers with copies.
- The match centre now requests only the current edition for its initial ball history and starts the WebSocket from the match snapshot cursor.
- `useMatchSocket` now shares one native WebSocket per match between ball and chat consumers in a browser tab.
- `recordDelivery` loads team rosters before opening the interactive transaction. The locked transaction now loads only the active innings and its stats, rather than every edition's innings and stats. Transaction timeout and pool size were not increased.

## Verification and limits

- Full typecheck, lint, and production build passed after these changes.
- WebSocket tests passed: 8/8, including two simultaneous same-match clients, coalesced existence checks, catch-up replay deduplication and the existing 60-client ordered-delivery test (observed avg 5.35 ms, p95 10 ms, max 10 ms).
- A simulator/database regression attempt could not connect to `localhost:5432`. Docker Desktop's API pipe is unavailable in this session, so database transaction behavior, production query latency, and the two-process test need rerunning after PostgreSQL/Redis are reachable.
- No code can guarantee Render won't restart if its health check repeatedly exceeds Render's health-check threshold. The supplied backend log has a health request at 8.20 seconds and contains no `uncaught_exception` record. Confirm the Render instance-failure event/exit code to distinguish health-check restart from process exit.
