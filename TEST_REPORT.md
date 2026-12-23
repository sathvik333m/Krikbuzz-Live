# Phase 11 — Integration Test Report

**Run date:** 2026-12-22  
**Scope:** Existing REST/WebSocket implementation, database-backed integration suite, and the Phase 11 fixes in this change.

## Result

- `npm test`: **70 passed, 0 failed** across 9 test files.
- `npm run typecheck`: passed for backend and frontend.
- `npm run lint`: passed for backend and frontend.
- `npm run build`: passed for backend and frontend.
- Tests ran against the configured PostgreSQL database. Docker Compose reported PostgreSQL and Redis healthy; direct checks returned PostgreSQL accepting connections and Redis `PONG`.

## Endpoint and contract checks

| Endpoint | Method | Checks and observed behavior |
| --- | --- | --- |
| `/api/health` | GET | `200 {status:"ok"}`; unknown routes return standard `404` envelope. |
| `/api/auth/signup` | POST | Valid signup returns `201 {token,user}`; invalid payload `400`; duplicate email `409`; public role elevation ignored; password hash omitted. |
| `/api/auth/login` | POST | Valid login returns `200 {token,user}`; wrong credentials `401`; login rate limit covered. |
| `/api/matches` | GET | `200` includes seeded `demo` and current score summary. |
| `/api/matches/:id/balls?since=<seq>` | GET | `200`, strictly ascending persisted deliveries after `since`; invalid query `400`; missing match `404`. |
| `/api/matches/:id/predictions` | POST | Bearer auth; allowed buckets `0-5`, `6-10`, `11+`; invalid input `400`; duplicate or locked over `409`; one of five concurrent identical submissions succeeds and four return `409`. |
| `/api/matches/:id/leaderboard` | GET | Public `200`, deterministic rank; settlement tests check exact, adjacent, and miss points. |
| `/api/matches/:id/chat` | POST | Bearer auth; 5 messages per 10 seconds per user per match; sixth request `429`; moderation rejection `422`; provider unavailable `503`; approved messages persist and broadcast. |
| `/api/matches/:id/ask` | POST | Stored match facts used for factual answers; unsupported and injection prompts refused; mocked provider timeout returns a safe unavailable answer. |
| `/api/matches/:id/simulate` | POST | Unauthenticated `401`, non-admin `403`, illegal scoring input `400`; admin lifecycle and delivery behavior tested. |
| `/ws?matchId=<id>&since=<seq>` | WS | Missing/invalid query rejected; unknown match close `4004`; ball payload type and monotonic sequence checked. |

Supplemental match snapshot, chat history, prediction history, and innings-summary routes are used by the frontend and covered where exercised by the suite. API docs were corrected to match current prediction (`innings`, `over`) and chat (`text`) payloads and synchronous fail-closed moderation behavior.

## WebSocket reliability

The `MatchWebSocketHub` integration benchmark connected **60 simultaneous clients** (above the requested 50), published five balls, and observed **300/300 client deliveries**. Every client received sequences `[1,2,3,4,5]` with no gaps or duplicates. The latest run measured **30.89 ms average, 49 ms p95, 52 ms maximum** from publish timestamp to client message handler. This is a local in-process test, not a network deployment benchmark.

Additional tests cover two match rooms without cross-delivery, configured and rejected browser origins, reconnect replay from sequence 10 followed by buffered/live events through 17, duplicate suppression during replay/live handoff, slow replay-buffer eviction, invalid connection parameters, and an approved chat event delivered over a real test WebSocket.

The tested slow-client case exceeds the replay buffer while history is loading. The separate `bufferedAmount` socket-send threshold is implemented but was not forced under a real network bottleneck.

## Predictions, chat, and AI

- Concurrent prediction uniqueness is enforced by a match-row transaction lock plus a PostgreSQL unique constraint; the race test observed one creation and four conflicts. The suite verifies locked-over behavior, settlement scoring, and leaderboard results.
- Chat checks cover per-match rate scope, concurrent distinct users, moderation rejection, provider-unavailable fail-closed response, persistence, and WebSocket event publication.
- AI tests use the injected Gemini transport, not a live Gemini account. They cover DB-grounded answers, missing stats, unsupported questions, prompt-injection refusal, timeout handling, retry, and duplicate job suppression. Live provider latency and model behavior remain unverified.

## Security and performance caveats

See [SECURITY_REVIEW.md](SECURITY_REVIEW.md) and [PERFORMANCE_REPORT.md](PERFORMANCE_REPORT.md). k6 was run in the official Docker image against the local backend. A read-only Prisma status check found two migrations and reported the configured local database up to date; a brand-new cloud database was not provisioned for this audit. This does not represent production traffic or a 100,000-client test; live Gemini provider behavior remains unverified.
