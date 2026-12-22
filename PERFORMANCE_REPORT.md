# Phase 11 — Performance and Reliability Report

**Date:** 2026-12-22

## Measurements completed

### WebSocket local integration benchmark

Source: `backend/tests/websocket.test.ts`, real `ws` server/client sockets on loopback, 60 connected clients, five sequential published ball events.

| Measure | Result |
| --- | ---: |
| Simultaneous clients | 60 |
| Ball publications | 5 |
| Expected deliveries | 300 |
| Observed deliveries | 300 / 300 |
| Missing or duplicate sequence values | 0 |
| Average publish-to-client-handler latency | 7.89 ms |
| p95 latency | 14 ms |
| Maximum latency | 15 ms |
| Ordering | Strictly increasing per client |

This verifies the requested under-one-second target in the local test process at more than 50 clients. The figures are not representative of Internet RTT, TLS, proxy, or multi-instance fan-out latency.

### k6 HTTP API load test

Source: `performance/phase11-api.js`; official `grafana/k6` Docker image, local backend at port 4000, 50 constant virtual users for 30 seconds. Each iteration requested health, match list, and the demo match detail. The latter two queries exercise PostgreSQL reads.

| Measure | Result |
| --- | ---: |
| Iterations | 9,088 |
| HTTP requests | 27,264 |
| Throughput | 905.45 requests/second |
| HTTP request failures | 0 / 27,264 (0.00%) |
| Checks | 27,264 / 27,264 passed |
| Request duration average | 54.84 ms |
| Request duration p95 | 98.62 ms |
| Request duration maximum | 189.51 ms |

The first run exposed a bad path assertion in the k6 script despite successful HTTP responses. The assertion was simplified to validate the route status, then the full run above passed. The failure was in the test script, not an observed API error.

### k6 WebSocket delivery test

Source: `performance/phase11-websocket.js`; official `grafana/k6` Docker image; 50 constant virtual users for 20 seconds. Each iteration opens a WebSocket from the current match sequence and closes after the next live event (replayed messages are excluded from the latency sample).

| Measure | Result |
| --- | ---: |
| Concurrent virtual users | 50 |
| WebSocket sessions | 450 |
| Live ball deliveries observed | 450 |
| Failed handshakes | 0 / 450 |
| Iterations timing out before a live ball | 0 / 450 |
| Event timestamp-to-client latency average | 24.6 ms |
| Event timestamp-to-client latency p95 | 40 ms |
| Maximum observed event latency | 41 ms |

These are local Docker-to-host results. Server `createdAt` to k6 callback time was used as the event latency measure; it includes the database-to-broadcast portion and local delivery, but not a calibrated external client clock. Strict multi-event ordering, duplicate suppression, replay, and room isolation are separately asserted by the 60-client Vitest WebSocket test.

### Other reliability checks

- Reconnect replay/live handoff test replays missed sequences and buffers live events; duplicate events are suppressed.
- Two match rooms receive only their own match events.
- Replay buffer overflow closes the slow consumer using close code `4008`.
- A chat event is delivered to an actual subscribed WebSocket test client.
- PostgreSQL-backed suite validates delivery ordering/persistence, innings transition, prediction uniqueness/scoring, leaderboard, and chat rate limiting.
- Local HTTP request logs during tests show individual health/match/AI/auth operations completing in milliseconds to low hundreds of milliseconds. These are functional-test samples with no controlled concurrency and are not an API load profile.

## Measurements unavailable

- **CPU/memory during load:** Docker stats were available, but the captured sample was a point-in-time check outside the k6 run. It showed PostgreSQL at 0.32% CPU / 89.09 MiB and Redis at 0.40% CPU / 10.13 MiB. These values are not load-period peaks. Backend host process heap/RSS, database pool utilization, and Redis latency were not captured.
- **Provider and network tests:** no live Gemini request or externally routed WebSocket test was performed.

## Expected first pressure points at 100,000 concurrent fans

This is an architectural assessment, not a measured capacity claim:

1. A single Node process must track every WebSocket session and serialize per-client JSON writes. File descriptors, heap for client/session buffers, and event-loop time are likely to constrain a single instance first.
2. The in-process `MatchEventBus` only fans out within one process. Redis is present as a client dependency, but the current event bridge does not provide a verified cross-instance WebSocket fan-out path. Multiple backend instances would not automatically broadcast a delivery to sockets connected elsewhere.
3. PostgreSQL connection pool and repeated match/scorecard queries would become a bottleneck under frequent polling and reconnect replay. Replay is paged, but database throughput and pool sizing were not benchmarked.
4. In-memory auth/Ask limiter fallback is per instance; abuse protection is weaker when Redis is unavailable. Chat Redis limiting is distributed only while Redis is healthy.
5. Gemini moderation is synchronous in the chat request and can add provider latency or reject requests with `503` when unavailable. It may be the first user-visible latency bottleneck for chat. Commentary is queued separately and deduplicates in-process, but the job queue is not a durable distributed worker system.

Before a 100,000-fan launch, add and benchmark a cross-instance event fan-out design, validate Redis/PostgreSQL sizing, load-test behind the production proxy, instrument event-loop delay and memory, and decide whether moderation requires a bounded asynchronous workflow. These are follow-up capacity requirements; Phase 11 did not certify them.

## Verification

`npm test`: 68/68 passed. `performance/phase11-api.js` and `performance/phase11-websocket.js` provide reproducible k6 scenarios. The backend and frontend TypeScript checks, lint, and production builds passed. Full checklist and contract coverage are in [TEST_REPORT.md](TEST_REPORT.md).
