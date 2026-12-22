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

### Other reliability checks

- Reconnect replay/live handoff test replays missed sequences and buffers live events; duplicate events are suppressed.
- Two match rooms receive only their own match events.
- Replay buffer overflow closes the slow consumer using close code `4008`.
- A chat event is delivered to an actual subscribed WebSocket test client.
- PostgreSQL-backed suite validates delivery ordering/persistence, innings transition, prediction uniqueness/scoring, leaderboard, and chat rate limiting.
- Local HTTP request logs during tests show individual health/match/AI/auth operations completing in milliseconds to low hundreds of milliseconds. These are functional-test samples with no controlled concurrency and are not an API load profile.

## Tools and measurements unavailable

- **k6:** not installed. Installation through the available `winget` source returned “No package found matching input criteria.” No k6 run, throughput, latency percentiles, or error-rate result is claimed.
- **Docker/Compose:** Docker Desktop engine pipe was unavailable. The project’s tests connected to the configured PostgreSQL database, but the Compose PostgreSQL/Redis containers were not started or measured here.
- **CPU/memory:** no process profiler or container metrics were available; no CPU, heap, RSS, database pool, or Redis measurements are claimed.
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

`npm test`: 68/68 passed. The backend and frontend TypeScript checks, lint, and production builds passed. Full checklist and contract coverage are in [TEST_REPORT.md](TEST_REPORT.md).
